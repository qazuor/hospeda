/**
 * Edition succession of recurring events (HOS-3086): the chain logic.
 *
 * An event can name, by hand in the admin, the event that continues it
 * (`events.succeeded_by_event_id`). This module owns the questions that link
 * raises; `event.succession-service.ts` wires them into `EventService`.
 *
 * - **Write**: is the link acceptable? No self-link, the successor must exist
 *   and not be deleted, no cycle, and no chain through the event may exceed
 *   {@link EVENT_SUCCESSION_MAX_DEPTH} hops. Every refusal is a
 *   `VALIDATION_ERROR` (400) with a typed {@link EventSuccessionErrorReason};
 *   anything the walk cannot prove safe (a pre-existing loop, the cap) FAILS
 *   CLOSED. {@link lockSuccessionNeighbourhood} makes the check and the write
 *   atomic against concurrent links.
 * - **Public read**: the LAST published edition of the chain is the 301
 *   target, so 2026 → 2027 → 2028 answers one single hop. A chain the walk
 *   cannot finish (loop, over the cap) resolves to nothing: never a partial
 *   target.
 * - **Cache**: which editions' public pages a change makes stale — every
 *   transitive predecessor, walked through soft-deleted editions exactly as
 *   the resolver walks through them.
 *
 * Every database access goes through an {@link EventSuccessionReader} port
 * (implemented by `EventSuccessionModel` in `@repo/db`), so the logic is
 * unit-testable without Postgres.
 */
import type { DrizzleClient, EventEditionRow, EventPredecessorRow } from '@repo/db';
import {
    EVENT_SUCCESSION_MAX_DEPTH,
    EventSuccessionErrorReason,
    type EventSuccessionErrorReasonValue,
    type EventSuccessorPublic,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { ServiceError } from '../../types';

export type { EventEditionRow, EventPredecessorRow };

/** Database port of the succession logic (see `EventSuccessionModel`). */
export interface EventSuccessionReader {
    /** Loads the given editions, soft-deleted ones included. */
    readonly findEditions: (input: {
        readonly ids: readonly string[];
        readonly tx?: DrizzleClient;
    }) => Promise<readonly EventEditionRow[]>;
    /** Loads the editions whose successor is one of `ids`, deleted ones included. */
    readonly findPredecessors: (input: {
        readonly ids: readonly string[];
        readonly tx?: DrizzleClient;
    }) => Promise<readonly EventPredecessorRow[]>;
    /** Locks the given rows `FOR UPDATE` in ascending id order. */
    readonly lockEditions: (input: {
        readonly ids: readonly string[];
        readonly tx: DrizzleClient;
    }) => Promise<readonly string[]>;
}

/**
 * Whether an edition is readable by the public: not deleted and APPROVED +
 * PUBLIC + ACTIVE (the public read floor, HOS-374 §7.6.1).
 *
 * @param input.edition - The edition row.
 * @returns `true` when the edition may be a 301 target.
 */
export const isPublishedEdition = ({ edition }: { readonly edition: EventEditionRow }): boolean =>
    edition.deletedAt === null &&
    edition.moderationState === ModerationStatusEnum.APPROVED &&
    edition.visibility === VisibilityEnum.PUBLIC &&
    edition.lifecycleState === LifecycleStatusEnum.ACTIVE;

const refuse = (reason: EventSuccessionErrorReasonValue, message: string): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        message,
        { field: 'succeededByEventId' },
        reason
    );

/** Result of {@link walkForward}. */
interface ForwardWalk {
    /** The editions visited, starting with `fromId` itself. */
    readonly nodes: readonly EventEditionRow[];
    /** How the walk ended: chain end, a repeated id, or still going at the cap. */
    readonly end: 'end' | 'loop' | 'cap';
}

/**
 * Follows the chain from `fromId` (included) through every edition, deleted or
 * not. Stops at the end of the chain, at a repeated id (`loop`) or once
 * `maxHops + 1` editions were read and the chain still continues (`cap`).
 */
async function walkForward({
    fromId,
    maxHops,
    reader,
    tx
}: {
    readonly fromId: string;
    readonly maxHops: number;
    readonly reader: EventSuccessionReader;
    readonly tx?: DrizzleClient;
}): Promise<ForwardWalk> {
    const nodes: EventEditionRow[] = [];
    const seen = new Set<string>();
    let cursor: string | null = fromId;
    while (cursor !== null) {
        if (seen.has(cursor)) return { nodes, end: 'loop' };
        if (nodes.length > maxHops) return { nodes, end: 'cap' };
        seen.add(cursor);
        const [row] = await reader.findEditions({ ids: [cursor], tx });
        if (!row) break;
        nodes.push(row);
        cursor = row.succeededByEventId;
    }
    return { nodes, end: 'end' };
}

/** Result of {@link collectPredecessors}. */
export interface PredecessorWalk {
    /** Every transitive predecessor, soft-deleted ones included. */
    readonly rows: readonly EventPredecessorRow[];
    /** Hops from the farthest predecessor down to the starting edition. */
    readonly depth: number;
    /** `true` when predecessors still existed past the cap. */
    readonly capped: boolean;
}

/**
 * Walks the predecessors of `eventId` backwards, level by level, THROUGH
 * soft-deleted editions (the public resolver walks through them, so a purge
 * that stopped at one would leave a stale page behind). Traversal only:
 * deciding which of these to purge is the caller's job.
 *
 * @param input.eventId - The edition to start from.
 * @param input.reader - Database port.
 * @param input.tx - Optional transaction.
 * @returns See {@link PredecessorWalk}.
 */
export async function collectPredecessors({
    eventId,
    reader,
    tx
}: {
    readonly eventId: string;
    readonly reader: EventSuccessionReader;
    readonly tx?: DrizzleClient;
}): Promise<PredecessorWalk> {
    const seen = new Set<string>([eventId]);
    const rows: EventPredecessorRow[] = [];
    let frontier: readonly string[] = [eventId];
    let depth = 0;
    while (frontier.length > 0) {
        const level = (await reader.findPredecessors({ ids: frontier, tx })).filter(
            (row) => !seen.has(row.id)
        );
        if (level.length === 0) break;
        if (depth === EVENT_SUCCESSION_MAX_DEPTH) return { rows, depth, capped: true };
        depth++;
        for (const row of level) {
            seen.add(row.id);
            rows.push(row);
        }
        frontier = level.map((row) => row.id);
    }
    return { rows, depth, capped: false };
}

/** Input of {@link validateSuccessionLink}. */
export interface ValidateSuccessionLinkInput {
    /** The event being written; absent on create (a new row has no predecessors). */
    readonly eventId?: string;
    /** The successor the write names. */
    readonly successorId: string;
    readonly reader: EventSuccessionReader;
    readonly tx?: DrizzleClient;
}

/**
 * Rejects an unacceptable succession link with a typed 400.
 *
 * Fails closed: a pre-existing loop in the successor's chain is refused as a
 * cycle, and a chain the walk cannot finish within the cap is refused as too
 * deep. The check counts the longest chain the link would create THROUGH the
 * event: its deepest predecessor, the new hop, and the successor's own chain.
 * Run it under {@link lockSuccessionNeighbourhood} so concurrent links cannot
 * both pass it.
 *
 * @param input - See {@link ValidateSuccessionLinkInput}.
 * @throws ServiceError `VALIDATION_ERROR` with a {@link EventSuccessionErrorReason}.
 */
export async function validateSuccessionLink({
    eventId,
    successorId,
    reader,
    tx
}: ValidateSuccessionLinkInput): Promise<void> {
    if (eventId !== undefined && eventId === successorId) {
        throw refuse(
            EventSuccessionErrorReason.SELF_LINK,
            'An event cannot be its own next edition'
        );
    }

    const forward = await walkForward({
        fromId: successorId,
        maxHops: EVENT_SUCCESSION_MAX_DEPTH,
        reader,
        tx
    });
    const successor = forward.nodes[0];
    if (!successor || successor.deletedAt !== null) {
        throw refuse(
            EventSuccessionErrorReason.TARGET_NOT_FOUND,
            'The next edition does not exist'
        );
    }
    if (eventId !== undefined && forward.nodes.some((node) => node.id === eventId)) {
        throw refuse(
            EventSuccessionErrorReason.CYCLE,
            'The next edition already continues to this event (cycle)'
        );
    }
    if (forward.end === 'loop') {
        throw refuse(EventSuccessionErrorReason.CYCLE, 'The next edition is part of a loop');
    }

    // Hops from the event to the end of its chain: the new link plus every
    // hop of the successor's own chain.
    const forwardHops = forward.nodes.length;
    const backward =
        eventId === undefined
            ? { depth: 0, capped: false }
            : await collectPredecessors({ eventId, reader, tx });
    if (
        forward.end === 'cap' ||
        backward.capped ||
        backward.depth + forwardHops > EVENT_SUCCESSION_MAX_DEPTH
    ) {
        throw refuse(
            EventSuccessionErrorReason.TOO_DEEP,
            `The chain of editions would exceed ${EVENT_SUCCESSION_MAX_DEPTH} links`
        );
    }
}

/**
 * Locks, `FOR UPDATE`, every edition a link from `eventId` to `successorId`
 * depends on: the event, the successor's chain and the event's predecessors.
 * On create there is no `eventId` yet (a new row has no predecessors), so only
 * the successor's chain is locked; that still serializes the create against
 * any write that would lengthen the same chain.
 *
 * The set is read, locked in ascending id order (so two writers on
 * overlapping chains queue instead of deadlocking), then read again; it
 * repeats until a read adds nothing new. Once it returns, none of those rows
 * can change until `tx` ends, so a {@link validateSuccessionLink} run after
 * it, and the write after that, see one frozen graph. Two opposite links
 * (A→B, B→A) thus serialize: the second validates against the first's commit
 * and is refused as a cycle.
 *
 * @param input.eventId - The event being written; absent on create.
 * @param input.successorId - The successor it names.
 * @param input.reader - Database port.
 * @param input.tx - The write's transaction.
 */
export async function lockSuccessionNeighbourhood({
    eventId,
    successorId,
    reader,
    tx
}: {
    readonly eventId?: string;
    readonly successorId: string;
    readonly reader: EventSuccessionReader;
    readonly tx: DrizzleClient;
}): Promise<void> {
    const locked = new Set<string>();
    // Each round locks at least one new row; the bound only guards a bug.
    for (let round = 0; round <= 4 * EVENT_SUCCESSION_MAX_DEPTH; round++) {
        const forward = await walkForward({
            fromId: successorId,
            maxHops: EVENT_SUCCESSION_MAX_DEPTH,
            reader,
            tx
        });
        const backward =
            eventId === undefined ? [] : (await collectPredecessors({ eventId, reader, tx })).rows;
        const wanted = [
            ...(eventId === undefined ? [] : [eventId]),
            ...forward.nodes.map((node) => node.id),
            ...backward.map((row) => row.id)
        ];
        const fresh = [...new Set(wanted)].filter((id) => !locked.has(id)).sort();
        if (fresh.length === 0) return;
        await reader.lockEditions({ ids: fresh, tx });
        for (const id of fresh) locked.add(id);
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
 * no edition names a successor. Unpublished or deleted editions in the middle
 * are walked through but never returned. FAIL CLOSED: a chain that loops or
 * still continues after {@link EVENT_SUCCESSION_MAX_DEPTH} hops resolves to
 * nothing, so the page answers its ordinary 200 instead of a partial target.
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
        const target = resolveOne({ edition, loaded });
        if (target) result.set(edition.id, { id: target.id, slug: target.slug });
    }
    return result;
}

/** Walks one edition's chain over the preloaded rows; `null` unless it ends cleanly. */
function resolveOne({
    edition,
    loaded
}: {
    readonly edition: { readonly id: string; readonly succeededByEventId?: string | null };
    readonly loaded: ReadonlyMap<string, EventEditionRow>;
}): EventEditionRow | null {
    const visited = new Set<string>([edition.id]);
    let cursor = edition.succeededByEventId ?? null;
    let hops = 0;
    let last: EventEditionRow | null = null;
    while (cursor !== null) {
        hops++;
        if (hops > EVENT_SUCCESSION_MAX_DEPTH || visited.has(cursor)) return null;
        visited.add(cursor);
        const row = loaded.get(cursor);
        if (!row) break;
        if (isPublishedEdition({ edition: row })) last = row;
        cursor = row.succeededByEventId;
    }
    return last;
}

/**
 * Returns the items with their resolved `successor` (see
 * {@link resolvePublishedSuccessors}). An item with no published successor is
 * returned as it came, without the key, so ordinary payloads do not change.
 *
 * @param input.items - Editions to enrich.
 * @param input.reader - Database port.
 * @returns The items, those with a published successor carrying `successor`.
 */
export async function attachPublishedSuccessors<
    T extends { readonly id: string; readonly succeededByEventId?: string | null }
>({
    items,
    reader
}: {
    readonly items: readonly T[];
    readonly reader: EventSuccessionReader;
}): Promise<Array<T & { readonly successor?: EventSuccessorPublic }>> {
    const successors = await resolvePublishedSuccessors({ editions: items, reader });
    return items.map((item) => {
        const successor = successors.get(item.id);
        return successor ? { ...item, successor } : item;
    });
}
