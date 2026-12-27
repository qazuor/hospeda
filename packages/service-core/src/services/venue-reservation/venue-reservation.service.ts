/**
 * venue-reservation.service.ts
 *
 * Table and VIP reservations at a venue (HOS-2275).
 *
 * A guest REQUESTS a reservation for N people on a service date; the venue
 * accepts, rejects or cancels it and marks attendance by hand. Capacity is ONE
 * integer per venue (people per night). Pending requests hold their people.
 * There are no payments.
 *
 * ## Where the rules live
 *
 * - The state machine is `transitions.ts` (one pure table).
 * - Dates, windows and expiry arithmetic are `time.ts` (pure, `now` injected).
 * - This file wires them to the database and decides authorization.
 *
 * ## Concurrency
 *
 * `request` runs in ONE transaction that locks the venue's setting row
 * (`SELECT ... FOR UPDATE`) and sums the night under the lock, so two requests
 * for the same venue can never both see the same free seats. Transitions are a
 * conditional `UPDATE ... WHERE status IN (...)`, whose affected-row count
 * settles a race with the expiry cron.
 *
 * ## Authorization
 *
 * Guest operations authorize by ROW: `user_id = actor.id`, anything else is
 * 404 (never 403, error-contract). Venue operations authorize by listing
 * ownership through `PermissionEnum` (`checkVenueCanEditOwn`); an actor who
 * does not own the listing gets 404 too, so a reservation id never confirms it
 * exists. A role never decides (G6). The plan gate (`venue_reservations`) is
 * the ROUTE's job; this service never reads entitlements.
 *
 * @module venue-reservation/service
 */

import {
    type DrizzleClient,
    VenueBirthdayBenefitModel,
    VenueModel,
    VenueReservationMemberModel,
    VenueReservationModel,
    VenueReservationSettingModel,
    withTransaction
} from '@repo/db';
import {
    type OpeningHours,
    PublicationStatusEnum,
    ServiceErrorCode,
    VENUE_RESERVATION_MAX_PENDING_PER_USER,
    VENUE_RESERVATION_REASONS,
    type VenueReservation,
    type VenueReservationAvailability,
    VenueReservationDecisionBodySchema,
    VenueReservationKindEnum,
    VenueReservationListQuerySchema,
    VenueReservationMemberStatusEnum,
    VenueReservationRequestBodySchema,
    type VenueReservationSettingOwner,
    VenueReservationSettingsBodySchema,
    VenueReservationStatusEnum
} from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { scheduleListingMediaRevalidation } from '../listing/listing-revalidation';
import { generateShortCode } from './short-code';
import {
    addDaysToDate,
    anonymizationCutoffDate,
    canGuestStillCancel,
    computeExpiresAt,
    isWithinBookingWindow,
    resolveArrival,
    toBuenosAiresDate
} from './time';
import {
    canApplyVenueReservationAction,
    VENUE_RESERVATION_TRANSITIONS,
    type VenueReservationAction
} from './transitions';
import { projectGuestView, projectOwnerView } from './venue-reservation.projections';
import type {
    AnonymizeOverdueResult,
    ExpireOverdueResult,
    VenueReservationAffectedMember,
    VenueReservationDayList,
    VenueReservationGuestList,
    VenueReservationGuestResult,
    VenueReservationOwnerResult,
    VenueReservationVenueRef,
    VenueReservationWithVenue
} from './venue-reservation.types';
import { generateGroupInviteToken } from './venue-reservation-extras';
import { resolveRequestExtras } from './venue-reservation-request-gates';
import {
    refuse,
    requireLiveVenue,
    requireManagedVenue,
    toErrorOutput,
    zodMessage
} from './venue-reservation-shared';

/** Max rows one expiry sweep moves. The next run (15 minutes later) takes the rest. */
const EXPIRY_BATCH_SIZE = 500;
/** Attempts to find a free short code before giving up. */
const SHORT_CODE_ATTEMPTS = 10;

/** Collaborators of {@link VenueReservationService}; every one is replaceable in tests. */
export interface VenueReservationServiceDeps {
    readonly reservationModel?: VenueReservationModel;
    readonly settingModel?: VenueReservationSettingModel;
    readonly venueModel?: VenueModel;
    /** Group members (HOS-2277). */
    readonly memberModel?: VenueReservationMemberModel;
    /** The venue's birthday benefit (HOS-2278). */
    readonly benefitModel?: VenueBirthdayBenefitModel;
    /** Runs `fn` inside one DB transaction. Defaults to `withTransaction`. */
    readonly runInTransaction?: <T>(fn: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    /** The clock. Defaults to `new Date()`. */
    readonly now?: () => Date;
    /** Short code source. Defaults to {@link generateShortCode}. */
    readonly newShortCode?: () => string;
}

/** Input of an owner-side transition. */
interface OwnerTransitionInput {
    readonly actor: Actor;
    readonly venueId: string;
    readonly reservationId: string;
    readonly note?: string;
}

/**
 * The business lines of a stored venue row. The `Venue` entity type does not
 * declare the column, the row does; read it through a narrowing, not a cast.
 */
function businessLinesOf(venue: object): readonly string[] {
    if (!('businessLines' in venue) || !Array.isArray(venue.businessLines)) return [];
    return venue.businessLines.filter((line): line is string => typeof line === 'string');
}

/**
 * Venue reservation service. See the module header for the rules.
 *
 * Every method returns a {@link ServiceOutput}: a refusal is a value with a
 * code and, for business rules, a stable `details.reason`; nothing here throws
 * to the caller.
 */
export class VenueReservationService {
    private readonly reservations: VenueReservationModel;
    private readonly settings: VenueReservationSettingModel;
    private readonly venues: VenueModel;
    private readonly members: VenueReservationMemberModel;
    private readonly benefits: VenueBirthdayBenefitModel;
    private readonly runInTransaction: <T>(fn: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    private readonly now: () => Date;
    private readonly newShortCode: () => string;

    constructor(deps: VenueReservationServiceDeps = {}) {
        this.reservations = deps.reservationModel ?? new VenueReservationModel();
        this.settings = deps.settingModel ?? new VenueReservationSettingModel();
        this.venues = deps.venueModel ?? new VenueModel();
        this.members = deps.memberModel ?? new VenueReservationMemberModel();
        this.benefits = deps.benefitModel ?? new VenueBirthdayBenefitModel();
        this.runInTransaction = deps.runInTransaction ?? ((fn) => withTransaction(fn));
        this.now = deps.now ?? (() => new Date());
        this.newShortCode = deps.newShortCode ?? (() => generateShortCode());
    }

    // ------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------

    /**
     * Reads a venue's reservation configuration (owner).
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @returns The setting, or `null` data when the venue has not configured it.
     */
    async getSettings({
        actor,
        venueId
    }: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<VenueReservationSettingOwner | null>> {
        try {
            await this.requireOwnedVenue({ actor, venueId });
            const row = await this.settings.findOne({ venueId });
            return {
                data: row
                    ? {
                          venueId,
                          totalCapacity: row.totalCapacity,
                          isEnabled: row.isEnabled,
                          allowsGroups: row.allowsGroups === true
                      }
                    : null
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to read reservation settings');
        }
    }

    /**
     * Sets a venue's nightly capacity and whether it takes reservations (owner).
     * Creates the setting on first use. Lowering the capacity below what is
     * already held does not touch existing reservations: it only limits new ones.
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @param params.input - `{ totalCapacity (1..5000), isEnabled, allowsGroups? }`.
     * @param params.isOwnerGroupEntitled - Asks whether the owner's plan grants
     *   `venue_group_reservations`. Turning `allowsGroups` ON needs it (403
     *   `ENTITLEMENT_REQUIRED`; a missing callback refuses too, fail closed);
     *   turning it OFF, or leaving it out, never asks.
     */
    async configureCapacity({
        actor,
        venueId,
        input,
        isOwnerGroupEntitled
    }: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly input: unknown;
        readonly isOwnerGroupEntitled?: (args: { readonly ownerId: string }) => Promise<boolean>;
    }): Promise<ServiceOutput<VenueReservationSettingOwner>> {
        try {
            const parsed = VenueReservationSettingsBodySchema.safeParse(input);
            if (!parsed.success) {
                return {
                    error: {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: `Validation failed: ${zodMessage(parsed.error)}`
                    }
                };
            }
            const venue = await this.requireOwnedVenue({ actor, venueId });
            const { totalCapacity, isEnabled, allowsGroups } = parsed.data;
            if (
                allowsGroups === true &&
                !(isOwnerGroupEntitled && (await isOwnerGroupEntitled({ ownerId: venue.ownerId })))
            ) {
                throw new ServiceError(
                    ServiceErrorCode.ENTITLEMENT_REQUIRED,
                    'Entitlement required',
                    { entitlementKey: 'venue_group_reservations' }
                );
            }
            let storedAllowsGroups = allowsGroups === true;
            await this.runInTransaction(async (tx) => {
                const existing = await this.settings.findOne({ venueId }, tx);
                if (existing) {
                    storedAllowsGroups = allowsGroups ?? existing.allowsGroups === true;
                    await this.settings.update(
                        { id: existing.id },
                        {
                            totalCapacity,
                            isEnabled,
                            ...(allowsGroups === undefined ? {} : { allowsGroups }),
                            updatedById: actor.id,
                            updatedAt: new Date()
                        },
                        tx
                    );
                } else {
                    await this.settings.create(
                        {
                            venueId,
                            totalCapacity,
                            isEnabled,
                            allowsGroups: storedAllowsGroups,
                            createdById: actor.id,
                            updatedById: actor.id
                        },
                        tx
                    );
                }
            });
            // The public page publishes `reservationsEnabled`; purge it. Best effort:
            // a Cloudflare outage never fails the write (see listing-revalidation).
            await scheduleListingMediaRevalidation({ entityType: 'venue', listing: venue });
            return {
                data: { venueId, totalCapacity, isEnabled, allowsGroups: storedAllowsGroups }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to configure reservation capacity');
        }
    }

    // ------------------------------------------------------------------
    // Availability
    // ------------------------------------------------------------------

    /**
     * Tells, publicly, whether a party fits a night. The answer is a boolean:
     * it carries no headcount and no capacity (AC-15). A venue that is not
     * published, has no setting or has paused reservations answers `false`.
     *
     * @param params.venueId - The venue.
     * @param params.date - Service date, `YYYY-MM-DD`.
     * @param params.partySize - People asked for.
     * @param params.isOwnerEntitled - Asks whether the owner's plan grants
     *   `venue_reservations` (the API supplies it); `false` answers `available: false`.
     */
    async availability({
        venueId,
        date,
        partySize,
        isOwnerEntitled
    }: {
        readonly venueId: string;
        readonly date: string;
        readonly partySize: number;
        readonly isOwnerEntitled?: (args: { readonly ownerId: string }) => Promise<boolean>;
    }): Promise<ServiceOutput<VenueReservationAvailability>> {
        try {
            const venue = await this.requirePublishedVenue({ venueId });
            // The owner's plan decides whether the public may book. A lapsed plan
            // answers the same `available: false` as a paused venue: the answer
            // never tells the plan apart from any other reason (HOS-1792 rule).
            if (isOwnerEntitled && !(await isOwnerEntitled({ ownerId: venue.ownerId }))) {
                return { data: { date, available: false } };
            }
            const setting = await this.settings.findOne({ venueId: venue.id });
            if (!setting?.isEnabled || setting.deletedAt) {
                return { data: { date, available: false } };
            }
            const today = toBuenosAiresDate({ instant: this.now() });
            const lastDay = addDaysToDate({ date: today, days: 60 });
            if (date < today || date > lastDay || partySize > setting.totalCapacity) {
                return { data: { date, available: false } };
            }
            const held = await this.reservations.sumHeldPeople({
                venueId: venue.id,
                reservationDate: date
            });
            return { data: { date, available: held + partySize <= setting.totalCapacity } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to compute availability');
        }
    }

    // ------------------------------------------------------------------
    // Guest operations
    // ------------------------------------------------------------------

    /**
     * Requests a reservation (guest). Validation order (spec 6.3): input shape,
     * booking window, venue published and reservations enabled, party size vs
     * capacity, kind vs business line, pending cap, arrival vs opening hours;
     * then, under the capacity lock, availability.
     *
     * @param params.actor - The guest; must have a verified email.
     * @param params.input - The request body (`VenueReservationRequestBodySchema`).
     * @param params.isOwnerEntitled - Asks whether the owner's plan grants
     *   `venue_reservations` (the API supplies it, reading the effective set). It is
     *   REQUIRED so a caller cannot forget it, and a `false` refuses with
     *   `RESERVATIONS_DISABLED`, the same reason a paused venue gets, so the answer
     *   never tells the plan apart from any other reason.
     * @param params.isOwnerGroupEntitled - Asks whether the owner's plan grants
     *   `venue_group_reservations` (HOS-2277, HOS-2278). REQUIRED so a caller cannot
     *   forget it; it is consulted only when the request asks for a group or a
     *   birthday, and a `false` refuses with the same `RESERVATIONS_DISABLED`.
     * @returns The new `REQUESTED` reservation with its venue.
     */
    async request({
        actor,
        input,
        isOwnerEntitled,
        isOwnerGroupEntitled
    }: {
        readonly actor: Actor;
        readonly input: unknown;
        readonly isOwnerEntitled: (args: { readonly ownerId: string }) => Promise<boolean>;
        readonly isOwnerGroupEntitled: (args: { readonly ownerId: string }) => Promise<boolean>;
    }): Promise<ServiceOutput<VenueReservationGuestResult>> {
        try {
            if (actor.emailVerified !== true) {
                throw new ServiceError(
                    ServiceErrorCode.EMAIL_NOT_VERIFIED,
                    'A verified email is required to request a reservation'
                );
            }
            const parsed = VenueReservationRequestBodySchema.safeParse(input);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Validation failed: ${zodMessage(parsed.error)}`
                );
            }
            const body = parsed.data;
            const venue = await this.requirePublishedVenue({ venueId: body.venueId });
            const requestedAt = this.now();
            const openingHours = (venue.openingHours ?? null) as OpeningHours | null;

            // 1. Booking window (OQ-12). The arrival is read leniently here, so a
            // request outside the opening hours is judged by the window first and
            // by the hours at the end (step 6), in the spec's order.
            const strict = resolveArrival({
                reservationDate: body.date,
                reservationTime: body.time,
                openingHours
            });
            const arrival = strict.ok
                ? strict.arrival
                : (
                      resolveArrival({
                          reservationDate: body.date,
                          reservationTime: body.time
                      }) as {
                          arrival: Date;
                      }
                  ).arrival;
            if (!isWithinBookingWindow({ now: requestedAt, arrival })) {
                refuse(
                    ServiceErrorCode.VALIDATION_ERROR,
                    VENUE_RESERVATION_REASONS.OUTSIDE_BOOKING_WINDOW,
                    'The date is outside the booking window'
                );
            }

            // 2. Reservations enabled, and the owner's plan grants them.
            if (!(await isOwnerEntitled({ ownerId: venue.ownerId }))) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.RESERVATIONS_DISABLED,
                    'This venue is not taking reservations'
                );
            }
            const setting = await this.settings.findOne({ venueId: venue.id });
            if (!setting?.isEnabled || setting.deletedAt) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.RESERVATIONS_DISABLED,
                    'This venue is not taking reservations'
                );
            }

            // 3. Party size vs capacity.
            if (body.partySize > setting.totalCapacity) {
                refuse(
                    ServiceErrorCode.VALIDATION_ERROR,
                    VENUE_RESERVATION_REASONS.PARTY_SIZE_EXCEEDS_CAPACITY,
                    'The party is larger than the venue capacity'
                );
            }

            // 4. Kind vs business line.
            this.assertKindAllowed({ kind: body.kind, businessLines: businessLinesOf(venue) });

            // 5. Pending cap (read again under the lock below).
            const pendingBefore = await this.reservations.countPendingForUser({
                userId: actor.id,
                venueId: venue.id
            });
            if (pendingBefore >= VENUE_RESERVATION_MAX_PENDING_PER_USER) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.PENDING_LIMIT_REACHED,
                    'Too many pending reservations at this venue'
                );
            }

            // 6. Arrival vs opening hours (only when the venue loaded them).
            if (!strict.ok) {
                refuse(
                    ServiceErrorCode.VALIDATION_ERROR,
                    VENUE_RESERVATION_REASONS.OUTSIDE_OPENING_HOURS,
                    'The arrival time is outside the opening hours'
                );
            }

            // 7. Group (HOS-2277) and birthday (HOS-2278) parts, when asked for.
            const extras = await resolveRequestExtras({
                body,
                venue,
                allowsGroups: setting.allowsGroups === true,
                isOwnerGroupEntitled,
                benefits: this.benefits
            });

            const contactName = body.contactName ?? actor.name?.trim();
            if (!contactName) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'A contact name is required'
                );
            }
            const expiresAt = computeExpiresAt({ requestedAt, arrival });

            const row = await this.runInTransaction(async (tx) => {
                // The lock: concurrent requests for this venue queue here.
                const locked = await this.reservations.lockSetting({ venueId: venue.id, tx });
                if (!locked?.isEnabled) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.RESERVATIONS_DISABLED,
                        'This venue is not taking reservations'
                    );
                }
                if (body.partySize > locked.totalCapacity) {
                    refuse(
                        ServiceErrorCode.VALIDATION_ERROR,
                        VENUE_RESERVATION_REASONS.PARTY_SIZE_EXCEEDS_CAPACITY,
                        'The party is larger than the venue capacity'
                    );
                }
                const duplicate = await this.reservations.findActiveSlot({
                    userId: actor.id,
                    venueId: venue.id,
                    reservationDate: body.date,
                    reservationTime: body.time,
                    tx
                });
                if (duplicate) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.DUPLICATE_REQUEST,
                        'This reservation was already requested'
                    );
                }
                const pending = await this.reservations.countPendingForUser({
                    userId: actor.id,
                    venueId: venue.id,
                    tx
                });
                if (pending >= VENUE_RESERVATION_MAX_PENDING_PER_USER) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.PENDING_LIMIT_REACHED,
                        'Too many pending reservations at this venue'
                    );
                }
                const held = await this.reservations.sumHeldPeople({
                    venueId: venue.id,
                    reservationDate: body.date,
                    tx
                });
                if (held + body.partySize > locked.totalCapacity) {
                    refuse(
                        ServiceErrorCode.ALREADY_EXISTS,
                        VENUE_RESERVATION_REASONS.NO_AVAILABILITY,
                        'No availability for that night'
                    );
                }
                const shortCode = await this.pickFreeShortCode({ tx });
                return this.reservations.create(
                    {
                        venueId: venue.id,
                        userId: actor.id,
                        kind: body.kind,
                        reservationDate: body.date,
                        reservationTime: body.time,
                        partySize: body.partySize,
                        status: VenueReservationStatusEnum.REQUESTED,
                        contactName,
                        contactPhone: body.phone,
                        note: body.note ?? null,
                        ...extras,
                        shortCode,
                        requestedAt,
                        expiresAt,
                        createdById: actor.id,
                        updatedById: actor.id
                    },
                    tx
                );
            });
            return {
                data: {
                    reservation: row,
                    venue: this.toVenueRef(venue),
                    guestView: projectGuestView({
                        row,
                        venue: { name: venue.name, slug: venue.slug }
                    }),
                    affectedMembers: []
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to request the reservation');
        }
    }

    /**
     * Lists the guest's own reservations (guest). Always scoped to the actor.
     *
     * @param params.actor - The guest.
     */
    async listForGuest({
        actor
    }: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<VenueReservationGuestList>> {
        try {
            const rows = await this.reservations.listForUser({ userId: actor.id });
            const venueIds = [...new Set(rows.map((row) => row.venueId))];
            const venues = venueIds.length > 0 ? await this.venues.findByIds(venueIds) : [];
            const byId = new Map(venues.map((v) => [v.id, { name: v.name, slug: v.slug }]));
            // ONE grouped query for the members of every group the guest organizes.
            const members = await this.members.listConfirmedByReservations({
                reservationIds: rows.filter((row) => row.groupName).map((row) => row.id)
            });
            return {
                data: {
                    items: rows.map((row) =>
                        projectGuestView({
                            row,
                            venue: byId.get(row.venueId) ?? null,
                            members: members.get(row.id) ?? []
                        })
                    )
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to list reservations');
        }
    }

    /**
     * Cancels a reservation (guest), up to 2 hours before the arrival (OQ-2).
     * A foreign or unknown id answers NOT_FOUND. The venue gets an email, which
     * the caller sends.
     *
     * @param params.actor - The guest; must own the row.
     * @param params.reservationId - The reservation.
     * @param params.input - Optional `{ note }`.
     */
    async cancelByGuest({
        actor,
        reservationId,
        input
    }: {
        readonly actor: Actor;
        readonly reservationId: string;
        readonly input?: unknown;
    }): Promise<ServiceOutput<VenueReservationGuestResult>> {
        try {
            // The guest's cancel takes no note of its own; the body is only validated.
            this.parseDecision({ input });
            const row = await this.reservations.findById(reservationId);
            if (!row || row.deletedAt || row.userId !== actor.id) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reservation not found');
            }
            const venue = await this.venues.findById(row.venueId);
            if (!venue) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reservation not found');
            }
            this.assertTransition({ action: 'CANCEL_BY_GUEST', status: row.status });
            const now = this.now();
            const arrival = this.arrivalOf({
                row,
                openingHours: (venue.openingHours ?? null) as OpeningHours | null
            });
            if (!canGuestStillCancel({ now, arrival })) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.TOO_LATE_TO_CANCEL,
                    'It is too late to cancel this reservation'
                );
            }
            const { updated, affectedMembers } = await this.applyTransitionWithMembers({
                action: 'CANCEL_BY_GUEST',
                row,
                set: { cancelledAt: now, updatedById: actor.id },
                now
            });
            return {
                data: {
                    reservation: updated,
                    venue: this.toVenueRef(venue),
                    guestView: projectGuestView({
                        row: updated,
                        venue: { name: venue.name, slug: venue.slug }
                    }),
                    affectedMembers
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to cancel the reservation');
        }
    }

    // ------------------------------------------------------------------
    // Venue operations
    // ------------------------------------------------------------------

    /**
     * Lists one service day of a venue's reservations (owner), earliest arrival
     * first, each with the guest's no-show count at THIS venue.
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @param params.query - `{ date, status? }`.
     */
    async listForDay({
        actor,
        venueId,
        query
    }: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly query: unknown;
    }): Promise<ServiceOutput<VenueReservationDayList>> {
        try {
            const parsed = VenueReservationListQuerySchema.safeParse(query);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Validation failed: ${zodMessage(parsed.error)}`
                );
            }
            await this.requireOwnedVenue({ actor, venueId });
            const { date, status } = parsed.data;
            const rows = await this.reservations.listForVenueDay({
                venueId,
                reservationDate: date,
                status
            });
            const counts = await this.reservations.countNoShowsByUser({
                venueId,
                userIds: [...new Set(rows.map((row) => row.userId))]
            });
            // ONE grouped query for the member counts of the whole day (no N+1).
            const memberCounts = await this.members.countConfirmedByReservations({
                reservationIds: rows.filter((row) => row.groupName).map((row) => row.id)
            });
            const pendingCount = rows.filter(
                (row) => row.status === VenueReservationStatusEnum.REQUESTED
            ).length;
            // Cross-date: a request for another night must not be invisible from this day.
            const pendingByDate = await this.reservations.countPendingByDate({
                venueId,
                fromDate: toBuenosAiresDate({ instant: this.now() })
            });
            return {
                data: {
                    date,
                    pendingCount,
                    pendingByDate,
                    items: rows.map((row) =>
                        projectOwnerView({
                            row,
                            noShowCount: counts.get(row.userId) ?? 0,
                            confirmedMembers: memberCounts.get(row.id) ?? 0
                        })
                    )
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to list reservations');
        }
    }

    /** Accepts a pending request (owner): `REQUESTED` to `CONFIRMED`. */
    async accept(input: OwnerTransitionInput): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        return this.ownerTransition({ ...input, action: 'ACCEPT' });
    }

    /** Rejects a pending request (owner), with an optional reason. */
    async reject(input: OwnerTransitionInput): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        return this.ownerTransition({ ...input, action: 'REJECT' });
    }

    /** Cancels a request or a confirmed reservation (owner). The guest gets an email. */
    async cancelByVenue(
        input: OwnerTransitionInput
    ): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        return this.ownerTransition({ ...input, action: 'CANCEL_BY_VENUE' });
    }

    /** Marks that the guest arrived (owner): `CONFIRMED` to `CHECKED_IN`. */
    async checkIn(
        input: OwnerTransitionInput
    ): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        return this.ownerTransition({ ...input, action: 'CHECK_IN' });
    }

    /**
     * Marks that the guest did not show up (owner), by hand: `CONFIRMED` to
     * `NO_SHOW`. Nothing automatic follows (OQ-8).
     */
    async markNoShow(
        input: OwnerTransitionInput
    ): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        return this.ownerTransition({ ...input, action: 'MARK_NO_SHOW' });
    }

    /**
     * Whether a venue holds `CONFIRMED` reservations. A venue that does cannot be
     * deleted (purged): the owner cancels them first, and each guest is told.
     *
     * @param params.venueId - The venue.
     */
    async hasConfirmedReservations({
        venueId
    }: {
        readonly venueId: string;
    }): Promise<ServiceOutput<{ readonly hasConfirmed: boolean }>> {
        try {
            const total = await this.reservations.countConfirmedForVenue({ venueId });
            return { data: { hasConfirmed: total > 0 } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to count confirmed reservations');
        }
    }

    // ------------------------------------------------------------------
    // Crons
    // ------------------------------------------------------------------

    /**
     * Expires every `REQUESTED` reservation whose `expires_at` has passed
     * (cron, every 15 minutes). Idempotent: a row already out of `REQUESTED` is
     * never matched again. Returns the rows it moved, so the caller can email
     * each guest exactly once.
     */
    async expireOverdue(): Promise<ServiceOutput<ExpireOverdueResult>> {
        try {
            const moved = await this.reservations.expireOverdue({
                now: this.now(),
                limit: EXPIRY_BATCH_SIZE
            });
            const venueIds = [...new Set(moved.map((row) => row.venueId))];
            const venues = venueIds.length > 0 ? await this.venues.findByIds(venueIds) : [];
            const byId = new Map(venues.map((v) => [v.id, this.toVenueRef(v)]));
            const expired: VenueReservationWithVenue[] = [];
            for (const reservation of moved) {
                const venue = byId.get(reservation.venueId);
                if (venue) expired.push({ reservation, venue });
            }
            return { data: { expired } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to expire reservations');
        }
    }

    /**
     * Blanks the name, phone and note of every reservation whose service date
     * is 90 days old or older (cron, daily; OQ-3). Idempotent.
     */
    async anonymizeOverdue(): Promise<ServiceOutput<AnonymizeOverdueResult>> {
        try {
            const now = this.now();
            const cutoffDate = anonymizationCutoffDate({ now });
            const anonymized = await this.reservations.anonymizeOverdue({ cutoffDate, now });
            return { data: { anonymized, cutoffDate } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to anonymize reservations');
        }
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /** Loads a live venue or throws NOT_FOUND. */
    private requireVenue({ venueId }: { readonly venueId: string }) {
        return requireLiveVenue({ venues: this.venues, venueId });
    }

    /** Loads a live, PUBLISHED venue or throws NOT_FOUND (a draft is not bookable). */
    private async requirePublishedVenue({ venueId }: { readonly venueId: string }) {
        const venue = await this.requireVenue({ venueId });
        if (venue.publicationStatus !== PublicationStatusEnum.PUBLISHED) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Venue not found');
        }
        return venue;
    }

    /** Loads a live venue the actor may manage; anyone else gets NOT_FOUND. */
    private requireOwnedVenue({
        actor,
        venueId
    }: {
        readonly actor: Actor;
        readonly venueId: string;
    }) {
        return requireManagedVenue({ venues: this.venues, actor, venueId });
    }

    private toVenueRef(venue: {
        readonly id: string;
        readonly name: string;
        readonly slug: string;
        readonly ownerId: string;
    }): VenueReservationVenueRef {
        return { id: venue.id, name: venue.name, slug: venue.slug, ownerId: venue.ownerId };
    }

    /** `TABLE` needs the `food` line, `VIP` needs `nightlife`. */
    private assertKindAllowed({
        kind,
        businessLines
    }: {
        readonly kind: VenueReservationKindEnum;
        readonly businessLines: readonly string[];
    }): void {
        const needed = kind === VenueReservationKindEnum.TABLE ? 'food' : 'nightlife';
        if (!businessLines.includes(needed)) {
            refuse(
                ServiceErrorCode.VALIDATION_ERROR,
                VENUE_RESERVATION_REASONS.KIND_NOT_ALLOWED_FOR_BUSINESS_LINE,
                'That reservation kind is not offered by this venue'
            );
        }
    }

    private parseDecision({ input }: { readonly input: unknown }): { note?: string } {
        const parsed = VenueReservationDecisionBodySchema.safeParse(input ?? {});
        if (!parsed.success) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                `Validation failed: ${zodMessage(parsed.error)}`
            );
        }
        return parsed.data;
    }

    /** The arrival instant of a stored row; falls back to the plain date and time. */
    private arrivalOf({
        row,
        openingHours
    }: {
        readonly row: VenueReservation;
        readonly openingHours: OpeningHours | null;
    }): Date {
        const time = row.reservationTime.slice(0, 5);
        const resolved = resolveArrival({
            reservationDate: row.reservationDate,
            reservationTime: time,
            openingHours
        });
        if (resolved.ok) return resolved.arrival;
        return (
            resolveArrival({ reservationDate: row.reservationDate, reservationTime: time }) as {
                arrival: Date;
            }
        ).arrival;
    }

    /** Refuses with INVALID_TRANSITION unless the table allows `action` from `status`. */
    private assertTransition({
        action,
        status
    }: {
        readonly action: VenueReservationAction;
        readonly status: VenueReservationStatusEnum;
    }): void {
        if (!canApplyVenueReservationAction({ action, status })) {
            refuse(
                ServiceErrorCode.ALREADY_EXISTS,
                VENUE_RESERVATION_REASONS.INVALID_TRANSITION,
                'The reservation cannot move from its current status'
            );
        }
    }

    /**
     * Applies a transition with the conditional UPDATE. When no row matches the
     * reservation moved under us (the expiry cron, another actor): INVALID_TRANSITION.
     */
    private async applyTransition({
        action,
        id,
        set,
        tx
    }: {
        readonly action: VenueReservationAction;
        readonly id: string;
        readonly set: Partial<VenueReservation>;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservation> {
        const { from, to } = VENUE_RESERVATION_TRANSITIONS[action];
        const updated = await this.reservations.transition({ id, from, to, set, tx });
        if (!updated) {
            refuse(
                ServiceErrorCode.ALREADY_EXISTS,
                VENUE_RESERVATION_REASONS.INVALID_TRANSITION,
                'The reservation cannot move from its current status'
            );
        }
        return updated;
    }

    /**
     * Applies a transition and, when a group reservation is CANCELLED, moves its
     * CONFIRMED members out in the SAME transaction (HOS-2277): by the venue they
     * become `CANCELLED_BY_VENUE`, by the organizer `CANCELLED_BY_ORGANIZER`. Any
     * other action, or an ordinary reservation, is the plain transition.
     */
    private async applyTransitionWithMembers({
        action,
        row,
        set,
        now
    }: {
        readonly action: VenueReservationAction;
        readonly row: VenueReservation;
        readonly set: Partial<VenueReservation>;
        readonly now: Date;
    }): Promise<{
        readonly updated: VenueReservation;
        readonly affectedMembers: readonly VenueReservationAffectedMember[];
    }> {
        const cascadeTo =
            action === 'CANCEL_BY_VENUE'
                ? VenueReservationMemberStatusEnum.CANCELLED_BY_VENUE
                : action === 'CANCEL_BY_GUEST'
                  ? VenueReservationMemberStatusEnum.CANCELLED_BY_ORGANIZER
                  : null;
        if (!row.groupName || cascadeTo === null) {
            return {
                updated: await this.applyTransition({ action, id: row.id, set }),
                affectedMembers: []
            };
        }
        return this.runInTransaction(async (tx) => {
            const updated = await this.applyTransition({ action, id: row.id, set, tx });
            const moved = await this.members.cancelAllConfirmed({
                reservationId: row.id,
                to: cascadeTo,
                now,
                tx
            });
            return {
                updated,
                affectedMembers: moved.map((m) => ({
                    userId: m.userId,
                    displayName: m.displayName
                }))
            };
        });
    }

    /** Shared body of the five owner transitions. */
    private async ownerTransition({
        actor,
        venueId,
        reservationId,
        note,
        action
    }: OwnerTransitionInput & {
        readonly action: VenueReservationAction;
    }): Promise<ServiceOutput<VenueReservationOwnerResult>> {
        try {
            const body = this.parseDecision({ input: note === undefined ? {} : { note } });
            const venue = await this.requireOwnedVenue({ actor, venueId });
            const row = await this.reservations.findById(reservationId);
            if (!row || row.deletedAt || row.venueId !== venue.id) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reservation not found');
            }
            this.assertTransition({ action, status: row.status });
            const now = this.now();
            // Attendance is only marked from the reservation day on (Argentina time).
            if (
                action === 'CHECK_IN' &&
                toBuenosAiresDate({ instant: now }) < row.reservationDate
            ) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.TOO_EARLY_TO_MARK,
                    'Attendance cannot be marked before the reservation day'
                );
            }
            // A request whose time ran out but the cron has not swept yet is
            // already expired for every purpose: it cannot be accepted.
            if (action === 'ACCEPT' && row.expiresAt.getTime() <= now.getTime()) {
                refuse(
                    ServiceErrorCode.ALREADY_EXISTS,
                    VENUE_RESERVATION_REASONS.INVALID_TRANSITION,
                    'The request has expired'
                );
            }
            const set: Partial<VenueReservation> = { updatedById: actor.id };
            if (action === 'ACCEPT' || action === 'REJECT') {
                set.decidedAt = now;
                set.decidedById = actor.id;
            }
            if (action === 'REJECT' || action === 'CANCEL_BY_VENUE') {
                set.decisionNote = body.note ?? null;
            }
            if (action === 'CANCEL_BY_VENUE') set.cancelledAt = now;
            if (action === 'CHECK_IN') set.checkedInAt = now;
            // The invite link exists only from the moment a group is CONFIRMED.
            if (action === 'ACCEPT' && row.groupName) {
                set.groupInviteToken = generateGroupInviteToken();
            }
            const { updated, affectedMembers } = await this.applyTransitionWithMembers({
                action,
                row,
                set,
                now
            });
            const counts = await this.reservations.countNoShowsByUser({
                venueId: venue.id,
                userIds: [updated.userId]
            });
            const memberCounts = await this.members.countConfirmedByReservations({
                reservationIds: updated.groupName ? [updated.id] : []
            });
            return {
                data: {
                    reservation: updated,
                    venue: this.toVenueRef(venue),
                    ownerView: projectOwnerView({
                        row: updated,
                        noShowCount: counts.get(updated.userId) ?? 0,
                        confirmedMembers: memberCounts.get(updated.id) ?? 0
                    }),
                    affectedMembers
                }
            };
        } catch (err) {
            return toErrorOutput(err, 'Failed to update the reservation');
        }
    }

    /** Finds a short code no row uses yet. */
    private async pickFreeShortCode({ tx }: { readonly tx: DrizzleClient }): Promise<string> {
        for (let attempt = 0; attempt < SHORT_CODE_ATTEMPTS; attempt++) {
            const candidate = this.newShortCode();
            if (!(await this.reservations.shortCodeExists({ shortCode: candidate, tx }))) {
                return candidate;
            }
        }
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Could not allocate a free reservation code'
        );
    }
}
