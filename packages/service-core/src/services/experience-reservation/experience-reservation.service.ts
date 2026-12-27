/**
 * Departure reservations (HOS-1040): a request for seats with no payment, on the
 * venue reservation pattern. Seats count only once CONFIRMED, and every write
 * that depends on that count locks the departure row first.
 *
 * A reservation, departure or experience that is not the caller's answers 404.
 *
 * @module experience-reservation/service
 */
import {
    type DrizzleClient,
    ExperienceDepartureModel,
    ExperienceReservationModel,
    type ExperienceReservationRecord,
    experienceModel,
    withTransaction
} from '@repo/db';
import {
    type AdminExperienceReservation,
    type ExperienceReservationGuest,
    type ExperienceReservationOwner,
    type ExperienceReservationReason,
    ExperienceReservationRequestSchema,
    type ExperienceReservationStatus,
    PermissionEnum,
    PublicationStatusEnum,
    EXPERIENCE_RESERVATION_REASONS as REASONS,
    ServiceErrorCode,
    VENUE_RESERVATION_MAX_PENDING_PER_USER,
    VENUE_RESERVATION_RETENTION_DAYS
} from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { hasStarted, refuseStarted } from '../experience/experience-departure.past';
import { generateShortCode } from '../venue-reservation/short-code';
import { toAdminView, toGuestView, toOwnerView } from './projections';
import {
    canApplyExperienceReservationAction,
    departureStatusFor,
    EXPERIENCE_RESERVATION_TRANSITIONS,
    type ExperienceReservationAction,
    hasBookingLead,
    isWithinGuestCancel,
    reservationExpiresAt
} from './rules';

const EXPIRY_BATCH_SIZE = 500;
const DAY_MS = 86_400_000;

/** A reservation as the mails need it, plus both client views. */
export interface ExperienceReservationResult {
    readonly record: ExperienceReservationRecord;
    readonly guestView: ExperienceReservationGuest;
    readonly ownerView: ExperienceReservationOwner;
}

/** Reads the listing owner's plan. Composed at the API boundary; must fail closed. */
export type ExperienceOwnerAllowance = (input: {
    readonly userId: string;
}) => Promise<{ readonly enabled: boolean; readonly limit: number | null }>;

function refuse(
    code: ServiceErrorCode,
    reason: ExperienceReservationReason,
    message: string
): never {
    throw new ServiceError(code, message, { reason }, reason);
}

const conflict = (reason: ExperienceReservationReason, message: string): never =>
    refuse(ServiceErrorCode.ALREADY_EXISTS, reason, message);

function notFound(what: string): never {
    throw new ServiceError(ServiceErrorCode.NOT_FOUND, `${what} not found`);
}

async function output<T>(run: () => Promise<T>): Promise<ServiceOutput<T>> {
    try {
        return { data: await run() };
    } catch (error) {
        if (error instanceof ServiceError) {
            const { code, message, details, reason } = error;
            return { error: { code, message, details, reason } };
        }
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: error instanceof Error ? error.message : 'Reservation operation failed'
            }
        };
    }
}

/** The reservation use cases. */
export class ExperienceReservationService {
    constructor(
        private readonly reservations = new ExperienceReservationModel(),
        private readonly departures = new ExperienceDepartureModel(),
        private readonly now: () => Date = () => new Date()
    ) {}

    /** A traveller asks for seats. */
    request({
        actor,
        input,
        ownerAllowance
    }: {
        readonly actor: Actor;
        readonly input: unknown;
        readonly ownerAllowance: ExperienceOwnerAllowance;
    }): Promise<ServiceOutput<ExperienceReservationResult>> {
        return output(async () => {
            if (actor.emailVerified !== true) {
                throw new ServiceError(
                    ServiceErrorCode.EMAIL_NOT_VERIFIED,
                    'A verified email is required to request a reservation'
                );
            }
            const parsed = ExperienceReservationRequestSchema.safeParse(input);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Validation failed: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
                );
            }
            const body = parsed.data;
            const departure = await this.departures.findOne({
                id: body.departureId,
                deletedAt: null
            });
            if (!departure) notFound('Departure');
            const listing = await experienceModel.findOne({
                id: departure.experienceId,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                deletedAt: null
            });
            if (!listing?.ownerId) notFound('Departure');

            const requestedAt = this.now();
            const disabled = () =>
                conflict(
                    REASONS.RESERVATIONS_DISABLED,
                    'This experience is not taking reservations'
                );
            const { enabled, limit } = await ownerAllowance({ userId: listing.ownerId });
            if (!listing.acceptsReservations || !enabled || limit === 0) disabled();
            // Only departures the public page shows (plan clipping) take requests.
            const visible = await this.departures.listUpcoming({
                experienceId: listing.id,
                ownerId: listing.ownerId,
                now: requestedAt,
                limit
            });
            if (!visible.some((row) => row.id === departure.id)) disabled();
            const contactName = body.contactName ?? actor.name?.trim();
            if (!contactName) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'A contact name is required'
                );
            }

            const id = await withTransaction(async (tx) => {
                await this.reservations.lockUser({ userId: actor.id, tx });
                const locked = await this.reservations.lockDeparture({
                    departureId: departure.id,
                    tx
                });
                if (!locked || locked.status === 'CANCELLED') return disabled();
                // Read from the locked row: the owner may have moved the outing meanwhile.
                if (!hasBookingLead({ now: requestedAt, startsAt: locked.startsAt })) {
                    refuse(
                        ServiceErrorCode.VALIDATION_ERROR,
                        REASONS.OUTSIDE_BOOKING_WINDOW,
                        'The departure is too soon to request'
                    );
                }
                if (
                    await this.reservations.hasLive({
                        userId: actor.id,
                        departureId: locked.id,
                        tx
                    })
                ) {
                    conflict(REASONS.DUPLICATE_REQUEST, 'This reservation was already requested');
                }
                await this.assertSeats({ departure: locked, partySize: body.partySize, tx });
                const pending = await this.reservations.countPending({
                    userId: actor.id,
                    experienceId: listing.id,
                    tx
                });
                if (pending >= VENUE_RESERVATION_MAX_PENDING_PER_USER) {
                    conflict(
                        REASONS.PENDING_LIMIT_REACHED,
                        'Too many pending reservations for this experience'
                    );
                }
                const row = await this.reservations.create(
                    {
                        departureId: locked.id,
                        experienceId: listing.id,
                        userId: actor.id,
                        partySize: body.partySize,
                        status: 'REQUESTED',
                        contactName,
                        contactPhone: body.contactPhone,
                        note: body.note ?? null,
                        shortCode: generateShortCode(),
                        requestedAt,
                        expiresAt: reservationExpiresAt({ requestedAt, startsAt: locked.startsAt }),
                        createdById: actor.id,
                        updatedById: actor.id
                    },
                    tx
                );
                return row.id;
            });
            return this.result(id);
        });
    }

    /** The caller's own reservations. */
    listForGuest({
        actor
    }: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<{ items: ExperienceReservationGuest[] }>> {
        return output(async () => {
            const now = this.now();
            const records = await this.reservations.listRecords({ userId: actor.id });
            return { items: records.map((record) => toGuestView({ record, now })) };
        });
    }

    /** The traveller cancels their own reservation, until 2 h before. */
    cancelByGuest({
        actor,
        reservationId
    }: {
        readonly actor: Actor;
        readonly reservationId: string;
    }): Promise<ServiceOutput<ExperienceReservationResult & { releasedSeats: boolean }>> {
        return output(async () => {
            const current = await this.reservations.findOne({
                id: reservationId,
                userId: actor.id,
                deletedAt: null
            });
            if (!current) notFound('Reservation');
            return this.transition({
                actor,
                reservationId,
                departureId: current.departureId,
                action: 'CANCEL_BY_GUEST'
            });
        });
    }

    /** The owner's list for one experience, pending first. */
    listForOwner({
        actor,
        experienceId
    }: {
        readonly actor: Actor;
        readonly experienceId: string;
    }): Promise<ServiceOutput<{ items: ExperienceReservationOwner[] }>> {
        return output(async () => {
            await this.assertOwner({ actor, experienceId });
            const records = await this.reservations.listRecords({ experienceId });
            const items = records.map(toOwnerView);
            return {
                items: [
                    ...items.filter((item) => item.status === 'REQUESTED'),
                    ...items.filter((item) => item.status !== 'REQUESTED')
                ]
            };
        });
    }

    /** Staff: one page of an experience's reservations, without phone or note. */
    listForAdmin({
        actor,
        experienceId,
        departureId,
        status,
        page,
        pageSize
    }: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly departureId?: string;
        readonly status?: ExperienceReservationStatus;
        readonly page: number;
        readonly pageSize: number;
    }): Promise<ServiceOutput<{ items: AdminExperienceReservation[]; total: number }>> {
        return output(async () => {
            if (!hasPermission(actor, PermissionEnum.EXPERIENCE_VIEW_ALL)) {
                throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Not allowed');
            }
            const listing = await experienceModel.findOne({ id: experienceId, deletedAt: null });
            if (!listing) notFound('Experience');
            const records = await this.reservations.listRecords({ experienceId, departureId });
            const matching = records.filter(
                (record) => !status || record.reservation.status === status
            );
            return {
                items: matching.slice((page - 1) * pageSize, page * pageSize).map(toAdminView),
                total: matching.length
            };
        });
    }

    /** The owner confirms, rejects or cancels. */
    decide({
        actor,
        experienceId,
        reservationId,
        action,
        note
    }: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly reservationId: string;
        readonly action: 'ACCEPT' | 'REJECT' | 'CANCEL_BY_OWNER';
        readonly note?: string;
    }): Promise<ServiceOutput<ExperienceReservationResult & { releasedSeats: boolean }>> {
        return output(async () => {
            await this.assertOwner({ actor, experienceId });
            const current = await this.reservations.findOne({
                id: reservationId,
                experienceId,
                deletedAt: null
            });
            if (!current) notFound('Reservation');
            return this.transition({
                actor,
                reservationId,
                departureId: current.departureId,
                action,
                note
            });
        });
    }

    /** Cron: expires unanswered requests and returns them for the mails. */
    expireOverdue(): Promise<ServiceOutput<{ expired: ExperienceReservationRecord[] }>> {
        return output(async () => {
            const ids = await this.reservations.expireOverdue({
                now: this.now(),
                limit: EXPIRY_BATCH_SIZE
            });
            return { expired: await this.reservations.listRecords({ ids }) };
        });
    }

    /** Cron: blanks contact data 90 days after the outing. */
    anonymizeOverdue(): Promise<ServiceOutput<{ anonymized: number }>> {
        return output(async () => {
            const now = this.now();
            const cutoff = new Date(now.getTime() - VENUE_RESERVATION_RETENTION_DAYS * DAY_MS);
            return { anonymized: await this.reservations.anonymizeOverdue({ cutoff, now }) };
        });
    }

    /** Purge blocker: confirmed seats on an outing still to come. */
    hasConfirmedReservations({
        experienceId
    }: {
        readonly experienceId: string;
    }): Promise<ServiceOutput<{ hasConfirmed: boolean }>> {
        return output(async () => ({
            hasConfirmed: await this.reservations.hasConfirmedFuture({
                experienceId,
                now: this.now()
            })
        }));
    }

    private async assertOwner({ actor, experienceId }: { actor: Actor; experienceId: string }) {
        const listing = await experienceModel.findOne({
            id: experienceId,
            ownerId: actor.id,
            deletedAt: null
        });
        if (!listing) notFound('Experience');
    }

    private async assertSeats({
        departure,
        partySize,
        tx
    }: {
        departure: { id: string; capacity: number | null; manuallyFull: boolean };
        partySize: number;
        tx: DrizzleClient;
    }) {
        const tallies = await this.reservations.tallies({ departureIds: [departure.id], tx });
        const confirmed = tallies.get(departure.id)?.confirmed ?? 0;
        if (
            departure.manuallyFull ||
            (departure.capacity !== null && confirmed + partySize > departure.capacity)
        ) {
            conflict(REASONS.NO_AVAILABILITY, 'There are not enough seats left');
        }
    }

    private async transition({
        actor,
        reservationId,
        departureId,
        action,
        note
    }: {
        actor: Actor;
        reservationId: string;
        departureId: string;
        action: ExperienceReservationAction;
        note?: string;
    }): Promise<ExperienceReservationResult & { releasedSeats: boolean }> {
        const previous = await withTransaction(async (tx) => {
            const departure = await this.reservations.lockDeparture({ departureId, tx });
            const row = await this.reservations.lockReservation({ reservationId, tx });
            // Read after both locks, so a wait cannot leave a stale deadline check.
            const now = this.now();
            if (!departure || !row) notFound('Reservation');
            const invalid = () =>
                conflict(REASONS.INVALID_TRANSITION, 'The reservation cannot change that way');
            if (!canApplyExperienceReservationAction({ action, status: row.status })) invalid();
            if (action === 'ACCEPT') {
                if (row.expiresAt <= now || departure.status === 'CANCELLED') invalid();
                await this.assertSeats({ departure, partySize: row.partySize, tx });
            }
            if (
                action === 'CANCEL_BY_GUEST' &&
                !isWithinGuestCancel({ now, startsAt: departure.startsAt })
            ) {
                conflict(REASONS.TOO_LATE_TO_CANCEL, 'It is too late to cancel this reservation');
            }
            if (action === 'CANCEL_BY_OWNER' && hasStarted({ startsAt: departure.startsAt, now })) {
                refuseStarted();
            }
            const cancelling = action === 'CANCEL_BY_GUEST' || action === 'CANCEL_BY_OWNER';
            await this.reservations.update(
                { id: reservationId },
                {
                    status: EXPERIENCE_RESERVATION_TRANSITIONS[action].to,
                    ...(cancelling
                        ? { cancelledAt: now }
                        : { decidedAt: now, decidedById: actor.id }),
                    ...(action === 'CANCEL_BY_GUEST' ? {} : { decisionNote: note ?? null }),
                    updatedAt: now,
                    updatedById: actor.id
                },
                tx
            );
            const tallies = await this.reservations.tallies({ departureIds: [departureId], tx });
            await this.departures.update(
                { id: departureId },
                {
                    status: departureStatusFor({
                        cancelled: departure.status === 'CANCELLED',
                        manuallyFull: departure.manuallyFull,
                        capacity: departure.capacity,
                        confirmed: tallies.get(departureId)?.confirmed ?? 0
                    }),
                    updatedAt: now
                },
                tx
            );
            return row.status;
        });
        return {
            ...(await this.result(reservationId)),
            releasedSeats: action === 'ACCEPT' || previous === 'CONFIRMED'
        };
    }

    private async result(id: string): Promise<ExperienceReservationResult> {
        const [record] = await this.reservations.listRecords({ ids: [id] });
        if (!record) notFound('Reservation');
        return {
            record,
            guestView: toGuestView({ record, now: this.now() }),
            ownerView: toOwnerView(record)
        };
    }
}
