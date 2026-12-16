/**
 * HOS-3086 — edition succession against a real PostgreSQL database.
 *
 * 1. **Concurrency.** Two admins link A→B and B→A at the same moment. Each
 *    update runs in its own transaction (no caller tx), exactly as the admin
 *    route does. A barrier holds both until each has READ the chain, so
 *    without row locks both validations would pass on the same snapshot and
 *    commit a cycle. With `lockSuccessionNeighbourhood` the second writer
 *    blocks on the first's `FOR UPDATE`, re-reads after its commit and is
 *    refused. Exactly one must win and no cycle may remain.
 * 2. **Predecessors through a soft-deleted edition.** The real
 *    `EventSuccessionModel` must return soft-deleted predecessors, so the
 *    purge walk reaches A in A → B(deleted) → C.
 *
 * Rows are COMMITTED (two connections must see them) and removed in
 * `afterAll`; this worker's database is dropped at teardown anyway.
 */
import {
    type DrizzleClient,
    destinations,
    eventLocations,
    eventOrganizers,
    events,
    rEntityTag,
    tags,
    users
} from '@repo/db';
import { EVENT_SUCCESSION_MAX_DEPTH, EventSuccessionErrorReason } from '@repo/schemas';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const scheduleRevalidation = vi.fn();
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation })
}));

import { schedulePredecessorRevalidation } from '../../../src/services/event/event.revalidation';
import { EventService } from '../../../src/services/event/event.service';
import type { EventSuccessionReader } from '../../../src/services/event/event.succession';
import { createEventSuccessionReader } from '../../../src/services/event/event.succession-write';
import { createSuperAdminActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedEvent } from './helpers';

type Seeded = Awaited<ReturnType<typeof seedEvent>>;
let base: Seeded | undefined;
const editionIds: string[] = [];

/**
 * Inserts one more edition reusing the FK chain of a single `seedEvent` (that
 * helper's SYSTEM tag has a fixed name, so it can only run once per database).
 */
const seed = async (db: DrizzleClient): Promise<string> => {
    base ??= await seedEvent(db);
    const id = crypto.randomUUID();
    await db.insert(events).values({
        id,
        slug: `succession-${id.slice(0, 8)}`,
        name: 'Succession Edition',
        summary: 'Succession edition summary',
        description: 'Succession edition description',
        category: 'OTHER',
        date: { start: new Date(), isAllDay: false },
        authorId: base.authorId,
        locationId: base.locationId,
        organizerId: base.organizerId,
        destinationId: base.destinationId,
        lifecycleState: 'ACTIVE'
    } as typeof events.$inferInsert);
    editionIds.push(id);
    return id;
};

/**
 * A real reader whose first `findEditions` in each of `parties` writers waits
 * until all of them got there (or 2 s passed), so every writer has read the
 * pre-write chain before any of them can write.
 */
const barrierReader = (parties: number): EventSuccessionReader => {
    const real = createEventSuccessionReader();
    const seenTx = new Set<unknown>();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
        setTimeout(resolve, 2_000);
    });
    return {
        ...real,
        findEditions: async (input) => {
            if (input.tx && !seenTx.has(input.tx)) {
                seenTx.add(input.tx);
                if (seenTx.size >= parties) release();
                await gate;
            }
            return real.findEditions(input);
        }
    };
};

describe('HOS-3086 — event succession (real Postgres)', () => {
    let db: DrizzleClient;

    beforeAll(() => {
        db = getServiceTestDb();
    });

    afterAll(async () => {
        if (editionIds.length > 0) {
            await db.delete(events).where(inArray(events.id, editionIds));
        }
        if (base) {
            await db.delete(rEntityTag).where(eq(rEntityTag.entityId, base.eventId));
            await db.delete(events).where(eq(events.id, base.eventId));
            await db.delete(tags).where(eq(tags.id, base.tagId));
            await db.delete(eventLocations).where(eq(eventLocations.id, base.locationId));
            await db.delete(eventOrganizers).where(eq(eventOrganizers.id, base.organizerId));
            await db.delete(destinations).where(eq(destinations.id, base.destinationId));
            await db.delete(users).where(eq(users.id, base.authorId));
        }
        await closeServiceTestPool();
    });

    it('A→B and B→A written at the same time: exactly one wins, no cycle remains', async () => {
        // Arrange
        const a = await seed(db);
        const b = await seed(db);
        const service = new EventService({
            logger: createLoggerMock(),
            successionReader: barrierReader(2)
        });
        // The actor must be a real user: `updated_by_id` is a foreign key.
        const actor = createSuperAdminActor({ id: base?.authorId });

        // Act
        const [first, second] = await Promise.all([
            service.update(actor, a, { succeededByEventId: b }),
            service.update(actor, b, { succeededByEventId: a })
        ]);

        // Assert
        const outcomes = [first, second];
        const won = outcomes.filter((result) => !result.error);
        const lost = outcomes.filter((result) => result.error);
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(1);
        expect(lost[0]?.error?.reason).toBe(EventSuccessionErrorReason.CYCLE);

        const rows = await db
            .select({ id: events.id, next: events.succeededByEventId })
            .from(events)
            .where(inArray(events.id, [a, b]));
        const next = new Map(rows.map((row) => [row.id, row.next]));
        const linked = [next.get(a), next.get(b)].filter((value) => value !== null);
        expect(linked).toHaveLength(1);
        expect(next.get(a) === b && next.get(b) === a).toBe(false);
    });

    it('A → B(soft-deleted) → C: the predecessor walk reaches A and purges it', async () => {
        // Arrange
        const a = await seed(db);
        const bId = await seed(db);
        const c = await seed(db);
        await db.update(events).set({ succeededByEventId: bId }).where(eq(events.id, a));
        await db
            .update(events)
            .set({ succeededByEventId: c, deletedAt: new Date() })
            .where(eq(events.id, bId));
        scheduleRevalidation.mockReset();

        // Act: C was just published, so the pages that 301 to it are stale.
        await schedulePredecessorRevalidation({
            eventId: c,
            reader: createEventSuccessionReader()
        });

        // Assert
        const purged = scheduleRevalidation.mock.calls.map(([arg]) => arg.id);
        expect(purged).toEqual([a]);
    });

    it('a create at the head racing an update at the tail never leaves a chain over the cap', async () => {
        // Arrange: C0 → … → C(MAX-1), MAX-1 links; U is a loose edition.
        const nodes: string[] = [];
        for (let n = 0; n < EVENT_SUCCESSION_MAX_DEPTH; n++) nodes.push(await seed(db));
        for (let n = 0; n < nodes.length - 1; n++) {
            await db
                .update(events)
                .set({ succeededByEventId: nodes[n + 1] })
                .where(eq(events.id, nodes[n] as string));
        }
        const head = nodes[0] as string;
        const tail = nodes[nodes.length - 1] as string;
        const loose = await seed(db);
        const service = new EventService({
            logger: createLoggerMock(),
            successionReader: barrierReader(2)
        });
        const actor = createSuperAdminActor({ id: base?.authorId });

        // Act: each alone is allowed (exactly MAX links); together they make MAX+1.
        const [created, extended] = await Promise.all([
            service.create(actor, {
                name: 'Succession New Head',
                summary: 'A new edition placed before the chain head.',
                description: 'A new edition placed before the chain head, for the race test.',
                category: 'OTHER',
                date: { start: new Date(), isAllDay: false },
                authorId: base?.authorId,
                locationId: base?.locationId,
                organizerId: base?.organizerId,
                destinationId: base?.destinationId,
                succeededByEventId: head
            } as never),
            service.update(actor, tail, { succeededByEventId: loose })
        ]);
        if (created.data?.id) editionIds.push(created.data.id);

        // Assert: exactly one wins; the other is refused as too deep.
        const outcomes = [created, extended];
        expect(outcomes.filter((result) => !result.error)).toHaveLength(1);
        expect(outcomes.filter((result) => result.error).map((r) => r.error?.reason)).toEqual([
            EventSuccessionErrorReason.TOO_DEEP
        ]);

        // And the longest chain in the database is still at most MAX links.
        const rows = await db
            .select({ id: events.id, next: events.succeededByEventId })
            .from(events)
            .where(
                inArray(events.id, [
                    ...nodes,
                    loose,
                    ...(created.data?.id ? [created.data.id] : [])
                ])
            );
        const next = new Map(rows.map((row) => [row.id, row.next]));
        let cursor: string | null | undefined = created.data?.id ?? head;
        let links = 0;
        while (cursor && next.get(cursor)) {
            cursor = next.get(cursor);
            links++;
        }
        expect(links).toBe(EVENT_SUCCESSION_MAX_DEPTH);
    });
});
