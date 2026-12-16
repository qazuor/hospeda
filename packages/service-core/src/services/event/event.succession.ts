/**
 * Edition succession of recurring events (HOS-3086).
 *
 * An event can name, by hand in the admin, the event that continues it
 * (`events.succeeded_by_event_id`). This module owns the three questions that
 * link raises, so the service only wires them:
 *
 * - **Write**: is the link acceptable? No self-link, the successor must exist
 *   and not be deleted, and the successor's own chain must not lead back to
 *   the event (no cycle). A refusal is a `VALIDATION_ERROR` (400) with a typed
 *   `reason` from {@link EventSuccessionErrorReason}.
 * - **Public read**: which published edition does a chain end in? The LAST
 *   published edition of the chain is the 301 target, so a 2026 → 2027 → 2028
 *   chain answers one single hop. Nothing unpublished is ever returned.
 * - **Cache**: when an edition changes state, which predecessors' public pages
 *   are stale? Every edition whose chain passes through it.
 *
 * Every database read goes through an {@link EventSuccessionReader} port so the
 * logic is unit-testable without Postgres.
 */
import { events as eventTable, getDb } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    EVENT_SUCCESSION_MAX_DEPTH,
    EventSuccessionErrorReason,
    type EventSuccessorPublic,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { and, inArray, isNull } from 'drizzle-orm';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import { ServiceError } from '../../types';

const successionLogger = createLogger('event-succession');

/** The columns of an edition the succession logic reads. */
export interface EventEditionRow {
    readonly id: string;
    readonly slug: string;
    readonly succeededByEventId: string | null;
    readonly moderationState: string;
    readonly visibility: string;
    readonly lifecycleState: string;
    readonly deletedAt: Date | null;
}

/** A predecessor edition, enough to schedule its revalidation. */
export interface EventPredecessorRow {
    readonly id: string;
    readonly slug: string;
}

/** Database port of the succession logic. */
export interface EventSuccessionReader {
    /** Loads the given editions, soft-deleted ones included. */
    readonly findEditions: (input: {
        readonly ids: readonly string[];
    }) => Promise<readonly EventEditionRow[]>;
    /** Loads the non-deleted editions whose successor is one of `ids`. */
    readonly findPredecessors: (input: {
        readonly ids: readonly string[];
    }) => Promise<readonly EventPredecessorRow[]>;
}

/**
 * The production {@link EventSuccessionReader}, backed by `@repo/db`.
 *
 * @returns A reader that queries the `events` table.
 */
export const createDbEventSuccessionReader = (): EventSuccessionReader => ({
    findEditions: async ({ ids }) => {
        if (ids.length === 0) return [];
        const rows = await getDb()
            .select({
                id: eventTable.id,
                slug: eventTable.slug,
                succeededByEventId: eventTable.succeededByEventId,
                moderationState: eventTable.moderationState,
                visibility: eventTable.visibility,
                lifecycleState: eventTable.lifecycleState,
                deletedAt: eventTable.deletedAt
            })
            .from(eventTable)
            .where(inArray(eventTable.id, [...ids]));
        return rows;
    },
    findPredecessors: async ({ ids }) => {
        if (ids.length === 0) return [];
        return getDb()
            .select({ id: eventTable.id, slug: eventTable.slug })
            .from(eventTable)
            .where(
                and(inArray(eventTable.succeededByEventId, [...ids]), isNull(eventTable.deletedAt))
            );
    }
});

/**
 * Whether an edition is readable by the public: not deleted and APPROVED +
 * PUBLIC + ACTIVE (the public read floor, HOS-374 §7.6.1).
 *
 * @param input - The edition row.
 * @returns `true` when the edition may be a 301 target.
 */
export const isPublishedEdition = ({ edition }: { readonly edition: EventEditionRow }): boolean =>
    edition.deletedAt === null &&
    edition.moderationState === ModerationStatusEnum.APPROVED &&
    edition.visibility === VisibilityEnum.PUBLIC &&
    edition.lifecycleState === LifecycleStatusEnum.ACTIVE;

/** Input of {@link validateSuccessionLink}. */
export interface ValidateSuccessionLinkInput {
    /** The event being written; absent on create (a new row has no chain). */
    readonly eventId?: string;
    /** The successor the write names. */
    readonly successorId: string;
    readonly reader: EventSuccessionReader;
}

/**
 * Rejects an unacceptable succession link with a typed 400.
 *
 * The walk follows the successor's chain through every edition, deleted or
 * unpublished ones included, because a cycle through a hidden edition is still
 * a cycle the day that edition comes back. It stops at a repeated id (a
 * pre-existing loop that does not involve this event) or at
 * {@link EVENT_SUCCESSION_MAX_DEPTH}.
 *
 * @param input - See {@link ValidateSuccessionLinkInput}.
 * @throws ServiceError `VALIDATION_ERROR` with a {@link EventSuccessionErrorReason}.
 */
export async function validateSuccessionLink({
    eventId,
    successorId,
    reader
}: ValidateSuccessionLinkInput): Promise<void> {
    if (eventId !== undefined && eventId === successorId) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'An event cannot be its own next edition',
            { field: 'succeededByEventId' },
            EventSuccessionErrorReason.SELF_LINK
        );
    }

    const [successor] = await reader.findEditions({ ids: [successorId] });
    if (!successor || successor.deletedAt !== null) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The next edition does not exist',
            { field: 'succeededByEventId' },
            EventSuccessionErrorReason.TARGET_NOT_FOUND
        );
    }
    if (eventId === undefined) return;

    const visited = new Set<string>([successor.id]);
    let nextId = successor.succeededByEventId;
    for (let depth = 0; nextId !== null && depth < EVENT_SUCCESSION_MAX_DEPTH; depth++) {
        if (nextId === eventId) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'The next edition already continues to this event (cycle)',
                { field: 'succeededByEventId' },
                EventSuccessionErrorReason.CYCLE
            );
        }
        if (visited.has(nextId)) return;
        visited.add(nextId);
        const [row] = await reader.findEditions({ ids: [nextId] });
        nextId = row?.succeededByEventId ?? null;
    }
}

/** Input of {@link resolvePublishedSuccessors}. */
export interface ResolvePublishedSuccessorsInput {
    /** The editions to resolve, each with its own `succeededByEventId`. */
    readonly editions: ReadonlyArray<{
        readonly id: string;
        readonly succeededByEventId?: string | null;
    }>;
    readonly reader: EventSuccessionReader;
}

/**
 * Resolves, for each edition that names a successor, the LAST published
 * edition of its chain.
 *
 * Batched level by level: one `IN` query per chain depth, and none at all when
 * no edition names a successor, so a list page of ordinary events costs
 * nothing. Unpublished or deleted editions in the middle of a chain are walked
 * through but never returned.
 *
 * @param input - See {@link ResolvePublishedSuccessorsInput}.
 * @returns Map from edition id to its published successor; editions without
 *   one are absent.
 */
export async function resolvePublishedSuccessors({
    editions,
    reader
}: ResolvePublishedSuccessorsInput): Promise<ReadonlyMap<string, EventSuccessorPublic>> {
    const loaded = new Map<string, EventEditionRow>();
    let frontier = new Set<string>();
    for (const edition of editions) {
        if (edition.succeededByEventId) frontier.add(edition.succeededByEventId);
    }

    for (let depth = 0; frontier.size > 0 && depth < EVENT_SUCCESSION_MAX_DEPTH; depth++) {
        const rows = await reader.findEditions({ ids: [...frontier] });
        const next = new Set<string>();
        for (const row of rows) {
            loaded.set(row.id, row);
            if (row.succeededByEventId && !loaded.has(row.succeededByEventId)) {
                next.add(row.succeededByEventId);
            }
        }
        frontier = next;
    }

    const result = new Map<string, EventSuccessorPublic>();
    for (const edition of editions) {
        const visited = new Set<string>([edition.id]);
        let cursor = edition.succeededByEventId ?? null;
        let last: EventEditionRow | undefined;
        while (cursor !== null && !visited.has(cursor)) {
            visited.add(cursor);
            const row = loaded.get(cursor);
            if (!row) break;
            if (isPublishedEdition({ edition: row })) last = row;
            cursor = row.succeededByEventId;
        }
        if (last) result.set(edition.id, { id: last.id, slug: last.slug });
    }
    return result;
}

/** Input of {@link attachPublishedSuccessors}. */
export interface AttachPublishedSuccessorsInput<
    T extends { readonly id: string; readonly succeededByEventId?: string | null }
> {
    readonly items: readonly T[];
    readonly reader: EventSuccessionReader;
}

/**
 * Returns the items with their resolved `successor` (see
 * {@link resolvePublishedSuccessors}). An item with no published successor is
 * returned as it came, without the key, so ordinary payloads do not change.
 * Items with a successor are copied, never mutated.
 *
 * @param input - See {@link AttachPublishedSuccessorsInput}.
 * @returns The items, those with a published successor carrying `successor`.
 */
export async function attachPublishedSuccessors<
    T extends { readonly id: string; readonly succeededByEventId?: string | null }
>({
    items,
    reader
}: AttachPublishedSuccessorsInput<T>): Promise<
    Array<T & { readonly successor?: EventSuccessorPublic }>
> {
    const successors = await resolvePublishedSuccessors({ editions: items, reader });
    return items.map((item) => {
        const successor = successors.get(item.id);
        return successor ? { ...item, successor } : item;
    });
}

/** Input of {@link schedulePredecessorRevalidation}. */
export interface SchedulePredecessorRevalidationInput {
    /** The edition whose state just changed. */
    readonly eventId: string;
    readonly reader: EventSuccessionReader;
}

/**
 * Purges the cached public pages of every edition whose chain passes through
 * `eventId`.
 *
 * Publishing, unpublishing, deleting or relinking an edition flips whether its
 * predecessors answer 301 or 200, and their cached page is tagged with their
 * own id, not this one's. Best-effort and silent: no revalidation service (a
 * test, a script) means nothing to purge, and a failure is logged, never
 * thrown, because the write it follows is already committed.
 *
 * @param input - See {@link SchedulePredecessorRevalidationInput}.
 */
export async function schedulePredecessorRevalidation({
    eventId,
    reader
}: SchedulePredecessorRevalidationInput): Promise<void> {
    const revalidation = getRevalidationService();
    if (!revalidation) return;
    try {
        const seen = new Set<string>([eventId]);
        let frontier: readonly string[] = [eventId];
        for (let depth = 0; frontier.length > 0 && depth < EVENT_SUCCESSION_MAX_DEPTH; depth++) {
            const predecessors = await reader.findPredecessors({ ids: frontier });
            const next: string[] = [];
            for (const predecessor of predecessors) {
                if (seen.has(predecessor.id)) continue;
                seen.add(predecessor.id);
                next.push(predecessor.id);
                revalidation.scheduleRevalidation({
                    entityType: 'event',
                    slug: predecessor.slug,
                    id: predecessor.id
                });
            }
            frontier = next;
        }
    } catch (error) {
        successionLogger.warn(
            { error, eventId },
            'Predecessor revalidation scheduling failed (non-blocking)'
        );
    }
}
