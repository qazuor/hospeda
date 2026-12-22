/**
 * Shared base of the venue guest list service (HOS-2274): helpers, the injected
 * clock and notifier, ownership loaders and row projections. The venue's side
 * lives in `venue-guest-list.owner-ops.ts` and the tourist's side plus the public
 * status in `venue-guest-list.service.ts`; both extend this class.
 *
 * @module services/venue-guest-list/base
 */
import {
    getDb,
    type SelectVenueEventGuestList,
    type SelectVenueGuestListEntry,
    users,
    venueEventGuestLists,
    venueEvents,
    venueGuestListEntries,
    venues,
    type withTransaction
} from '@repo/db';
import {
    ServiceErrorCode,
    VENUE_GUEST_LIST_ANONYMIZED_NAME,
    VENUE_GUEST_LIST_DISPLAY_NAME_MAX,
    VenueGuestEntryStatusEnum,
    type VenueGuestListConfig,
    VenueGuestListDateSchema,
    type VenueGuestListMyEntry
} from '@repo/schemas';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import type { VenueGuestListNotifier } from './venue-guest-list.ports';
import { canGuestCancel, type GuestListEventTiming } from './venue-guest-list.transitions';

/** Reason of a refused transition (entry not in a state that allows the action). */
export const VENUE_GUEST_LIST_REASON_INVALID_TRANSITION = 'INVALID_TRANSITION';
/** Reason of a check-in attempted before the event day (HOS-3194). */
export const VENUE_GUEST_LIST_REASON_TOO_EARLY_TO_MARK = 'TOO_EARLY_TO_MARK';
/** Reason of a guest cancel attempted inside the cutoff. */
export const VENUE_GUEST_LIST_REASON_CANCEL_WINDOW_CLOSED = 'CANCEL_WINDOW_CLOSED';

export const MY_ENTRIES_LIMIT = 100;
export const FALLBACK_DISPLAY_NAME = 'Invitado';
export type Tx = Parameters<Parameters<typeof withTransaction>[0]>[0];

/** A 409 refusal carrying its machine reason. */
export function conflict(input: {
    readonly reason: string;
    readonly message: string;
    readonly details?: unknown;
}): ServiceError {
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        input.message,
        input.details ?? { reason: input.reason },
        input.reason
    );
}

export const notFound = (entityName: string): ServiceError => entityNotFoundError({ entityName });

/** Turns a thrown {@link ServiceError} into a `ServiceOutput` error; anything else is rethrown. */
export function toErrorOutput(error: unknown): {
    readonly error: NonNullable<ServiceOutput<never>['error']>;
} {
    if (error instanceof ServiceError) {
        return {
            error: {
                code: error.code,
                message: error.message,
                details: error.details,
                reason: error.reason
            }
        };
    }
    throw error;
}

/** Whether a driver error is a unique violation (SQLSTATE 23505), on the error or its cause. */
export function isUniqueViolation(error: unknown): boolean {
    const direct = (error as { code?: string } | null)?.code;
    const cause = (error as { cause?: { code?: string } } | null)?.cause?.code;
    return direct === '23505' || cause === '23505';
}

/** Event columns the rules read, plus the venue it hangs from. */
export interface EventRow extends GuestListEventTiming {
    readonly id: string;
    readonly venueId: string;
    readonly title: string;
}

export const toTiming = (row: {
    id: string;
    venueId: string;
    title: string;
    recurrence: 'once' | 'weekly';
    date: string | null;
    weekday: number | null;
    startTime: string;
    isActive: boolean;
}): EventRow => ({
    id: row.id,
    venueId: row.venueId,
    title: row.title,
    recurrence: row.recurrence,
    date: row.date,
    weekday: row.weekday,
    startTime: row.startTime.slice(0, 5),
    isActive: row.isActive
});

/** Projects a list row onto the wire config. */
export const toConfig = (row: SelectVenueEventGuestList): VenueGuestListConfig => ({
    id: row.id,
    eventId: row.eventId,
    isOpen: row.isOpen,
    capacity: row.capacity,
    closesBeforeStartMinutes: row.closesBeforeStartMinutes,
    maxCompanions: row.maxCompanions,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
});

/** Constructor options. */
export type VenueGuestListServiceConfig = ServiceConfig & {
    /** Notifier port; defaults to a no-op. Called after commit, failures only logged. */
    readonly notifier?: VenueGuestListNotifier | (() => VenueGuestListNotifier);
    /** Injected clock (tests). */
    readonly now?: () => Date;
};

/**
 * Guest list service. See the module docblock for the contract.
 */
export class VenueGuestListBase {
    protected readonly logger: ServiceConfig['logger'];
    protected readonly notifierSource: VenueGuestListServiceConfig['notifier'];
    protected readonly clock: () => Date;

    constructor(config: VenueGuestListServiceConfig = {}) {
        this.logger = config.logger;
        this.notifierSource = config.notifier;
        this.clock = config.now ?? (() => new Date());
    }

    protected get notifier(): VenueGuestListNotifier | undefined {
        return typeof this.notifierSource === 'function'
            ? this.notifierSource()
            : this.notifierSource;
    }

    /** Fire-and-forget safe notification: a failure is logged, never thrown. */
    protected async notify(input: {
        readonly kind: keyof VenueGuestListNotifier;
        readonly entryId: string;
    }): Promise<void> {
        try {
            await this.notifier?.[input.kind]({ entryId: input.entryId });
        } catch (error) {
            this.logger?.error(
                { err: error, entryId: input.entryId, kind: input.kind },
                'venue guest list notification failed'
            );
        }
    }

    // ------------------------------------------------------------------
    // Ownership
    // ------------------------------------------------------------------

    /** The venue must be live and the actor's; anything else is a 404. */
    protected async requireOwnedVenue(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly tx?: Tx;
    }): Promise<void> {
        const db = input.tx ?? getDb();
        const [venue] = await db
            .select({ ownerId: venues.ownerId, deletedAt: venues.deletedAt })
            .from(venues)
            .where(eq(venues.id, input.venueId))
            .limit(1);
        if (!venue || venue.deletedAt || venue.ownerId !== input.actor.id) {
            throw notFound('venue');
        }
    }

    /** The event must belong to the venue; anything else is a 404. */
    protected async requireVenueEvent(input: {
        readonly venueId: string;
        readonly eventId: string;
        readonly tx?: Tx;
    }): Promise<EventRow> {
        const db = input.tx ?? getDb();
        const [event] = await db
            .select()
            .from(venueEvents)
            .where(and(eq(venueEvents.id, input.eventId), eq(venueEvents.venueId, input.venueId)))
            .limit(1);
        if (!event) throw notFound('venueEvent');
        return toTiming(event);
    }

    protected async requireList(input: {
        readonly eventId: string;
        readonly tx?: Tx;
        readonly lock?: boolean;
    }): Promise<SelectVenueEventGuestList> {
        const db = input.tx ?? getDb();
        const query = db
            .select()
            .from(venueEventGuestLists)
            .where(
                and(
                    eq(venueEventGuestLists.eventId, input.eventId),
                    isNull(venueEventGuestLists.deletedAt)
                )
            );
        const [list] = await (input.lock ? query.for('update') : query);
        if (!list) throw notFound('venueEventGuestList');
        return list;
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    protected parseDate(date: string): string {
        const parsed = VenueGuestListDateSchema.safeParse(date);
        if (!parsed.success) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'zodError.venue.eventDate.invalid'
            );
        }
        return parsed.data;
    }

    /** The name the venue will see: profile display name, else first and last name, else a neutral label. NEVER the email. */
    protected async readDisplayName(input: {
        readonly tx: Tx;
        readonly userId: string;
    }): Promise<string> {
        const [user] = await input.tx
            .select({
                displayName: users.displayName,
                firstName: users.firstName,
                lastName: users.lastName
            })
            .from(users)
            .where(eq(users.id, input.userId))
            .limit(1);
        const full = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
        const name = (user?.displayName?.trim() || full || FALLBACK_DISPLAY_NAME).slice(
            0,
            VENUE_GUEST_LIST_DISPLAY_NAME_MAX
        );
        return name === VENUE_GUEST_LIST_ANONYMIZED_NAME ? FALLBACK_DISPLAY_NAME : name;
    }

    protected async loadMyEntry(input: {
        readonly userId: string;
        readonly entryId: string;
    }): Promise<VenueGuestListMyEntry | undefined> {
        const rows = await this.myEntriesQuery({ userId: input.userId, entryId: input.entryId });
        return rows[0];
    }

    protected async myEntriesQuery(input: {
        readonly userId: string;
        readonly entryId?: string;
    }): Promise<VenueGuestListMyEntry[]> {
        const now = this.clock();
        const rows = await getDb()
            .select({
                entry: venueGuestListEntries,
                event: venueEvents,
                venueName: venues.name,
                venueSlug: venues.slug
            })
            .from(venueGuestListEntries)
            .innerJoin(
                venueEventGuestLists,
                eq(venueGuestListEntries.guestListId, venueEventGuestLists.id)
            )
            .innerJoin(venueEvents, eq(venueEventGuestLists.eventId, venueEvents.id))
            .innerJoin(venues, eq(venueEvents.venueId, venues.id))
            .where(
                and(
                    eq(venueGuestListEntries.userId, input.userId),
                    isNull(venueGuestListEntries.deletedAt),
                    ...(input.entryId ? [eq(venueGuestListEntries.id, input.entryId)] : [])
                )
            )
            .orderBy(
                desc(venueGuestListEntries.occurrenceDate),
                desc(venueGuestListEntries.createdAt)
            )
            .limit(MY_ENTRIES_LIMIT);
        return rows.map(
            ({
                entry,
                event,
                venueName,
                venueSlug
            }: {
                entry: SelectVenueGuestListEntry;
                event: typeof venueEvents.$inferSelect;
                venueName: string;
                venueSlug: string;
            }) => {
                const startTime = event.startTime.slice(0, 5);
                return {
                    id: entry.id,
                    status: entry.status as VenueGuestEntryStatusEnum,
                    occurrenceDate: entry.occurrenceDate,
                    partySize: entry.partySize,
                    shortCode: entry.shortCode,
                    canCancel:
                        entry.status === VenueGuestEntryStatusEnum.CONFIRMED &&
                        canGuestCancel({ date: entry.occurrenceDate, startTime, now }),
                    eventId: event.id,
                    eventTitle: event.title,
                    startTime,
                    venueId: event.venueId,
                    venueName,
                    venueSlug
                };
            }
        );
    }
}
