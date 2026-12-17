/**
 * `EventService` wiring of edition succession (HOS-3086): the database port,
 * the locked write of a link, and the successor attached to public reads.
 *
 * Kept out of `event.service.ts` so that file does not grow; the chain logic
 * itself is in `event.succession.ts`.
 */
import { type DrizzleClient, EventSuccessionModel } from '@repo/db';
import type { Event, EventSuccessorPublic } from '@repo/schemas';
import {
    attachPublishedSuccessors,
    type EventSuccessionReader,
    lockSuccessionNeighbourhood,
    validateSuccessionLink
} from './event.succession';

/**
 * The production {@link EventSuccessionReader}, backed by
 * `EventSuccessionModel`. The model is built on first use, so a service whose
 * reads never touch a chain never needs it (and unit tests that mock
 * `@repo/db` wholesale keep working).
 *
 * @returns A lazy database-backed reader.
 */
export function createEventSuccessionReader(): EventSuccessionReader {
    let model: EventSuccessionModel | undefined;
    const get = (): EventSuccessionModel => {
        model ??= new EventSuccessionModel();
        return model;
    };
    return {
        findEditions: (input) => get().findEditions(input),
        findPredecessors: (input) => get().findPredecessors(input),
        lockEditions: (input) => get().lockEditions(input)
    };
}

/** Input of {@link writeWithSuccessionCheck}. */
export interface WriteWithSuccessionCheckInput<T> {
    /** The event being updated. */
    readonly eventId: string;
    /** The final update payload. */
    readonly payload: Partial<Event>;
    /** The caller's transaction, when it gave one. */
    readonly tx: DrizzleClient | undefined;
    readonly reader: EventSuccessionReader;
    /** Opens a transaction when the caller gave none. */
    readonly runInTransaction: (run: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    /** The row write itself, run inside the same transaction. */
    readonly write: (tx: DrizzleClient | undefined) => Promise<T>;
}

/**
 * Runs an event update, and when it SETS a successor, validates the link and
 * writes it atomically.
 *
 * Inside one transaction (the caller's, or a new one) it locks the chain
 * around the link `FOR UPDATE` ({@link lockSuccessionNeighbourhood}),
 * validates against that frozen graph ({@link validateSuccessionLink}) and
 * only then writes. Two concurrent opposite links (A→B, B→A) therefore queue:
 * the first commits, the second sees it and is refused as a cycle. An update
 * that leaves the link alone, or clears it (`null`), cannot create a cycle or
 * deepen a chain and is written as before.
 *
 * @param input - See {@link WriteWithSuccessionCheckInput}.
 * @returns Whatever `write` returns.
 * @throws ServiceError `VALIDATION_ERROR` with the succession reason.
 */
export async function writeWithSuccessionCheck<T>({
    eventId,
    payload,
    tx,
    reader,
    runInTransaction,
    write
}: WriteWithSuccessionCheckInput<T>): Promise<T> {
    const successorId = payload.succeededByEventId;
    if (typeof successorId !== 'string') return write(tx);
    const run = async (writeTx: DrizzleClient): Promise<T> => {
        await lockSuccessionNeighbourhood({ eventId, successorId, reader, tx: writeTx });
        await validateSuccessionLink({ eventId, successorId, reader, tx: writeTx });
        return write(writeTx);
    };
    return tx ? run(tx) : runInTransaction(run);
}

/**
 * Validates the successor a CREATE names. Inside the create's transaction it
 * first locks the successor's chain `FOR UPDATE`, so a concurrent write that
 * lengthens that chain (or links its tail) queues behind the insert, or the
 * insert behind it, and the second one sees the first and is refused past
 * the cap. Without a transaction it can only validate.
 *
 * @param input.successorId - The successor the new event names.
 * @param input.reader - Succession port.
 * @param input.tx - The create's transaction, when it has one.
 * @throws ServiceError `VALIDATION_ERROR` with the succession reason.
 */
export async function checkCreateSuccession({
    successorId,
    reader,
    tx
}: {
    readonly successorId: string;
    readonly reader: EventSuccessionReader;
    readonly tx: DrizzleClient | undefined;
}): Promise<void> {
    if (tx) await lockSuccessionNeighbourhood({ successorId, reader, tx });
    await validateSuccessionLink({ successorId, reader, tx });
}

/**
 * Attaches the published successor to one event read (see
 * `attachPublishedSuccessors`); `null` passes through.
 *
 * @param input.entity - The event, or `null`.
 * @param input.reader - Succession port.
 * @returns The event, with `successor` when it has a published one.
 */
export async function withPublishedSuccessor<T extends Event>({
    entity,
    reader
}: {
    readonly entity: T | null;
    readonly reader: EventSuccessionReader;
}): Promise<(T & { readonly successor?: EventSuccessorPublic }) | null> {
    if (!entity) return entity;
    const [item] = await attachPublishedSuccessors({ items: [entity], reader });
    return item ?? entity;
}
