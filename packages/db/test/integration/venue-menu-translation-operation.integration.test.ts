import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { getMonthlyCallCount } from '../../../ai-core/src/usage/reporting/monthly-call-count.ts';
import { recordAiUsage } from '../../../ai-core/src/usage/usage-recorder.ts';
import {
    admitVenueMenuTranslationBatch,
    releaseVenueMenuTranslationBatch,
    VENUE_MENU_TRANSLATION_OPERATION_TTL_MS
} from '../../src/models/venue/venue-menu-translation-operation.model.ts';
import { venueMenuTranslationOperation } from '../../src/schemas/ai/venue-menu-translation-operation.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import {
    closeTestPool,
    getTestPool,
    testData,
    withCleanSlate,
    withTestTransaction
} from './helpers.ts';

type Admission = Parameters<typeof admitVenueMenuTranslationBatch>[0];

const readCount = ({
    ownerId,
    tx,
    now
}: { ownerId: string } & Parameters<Admission['checkQuota']>[0]) =>
    getMonthlyCallCount({ userId: ownerId, features: ['translate'], now, tx });

describe('persisted menu translation admission', () => {
    afterAll(closeTestPool);

    it('scopes quota by owner and listing, charges once across batches and keeps their actual spend', async () => {
        await withTestTransaction(async (tx) => {
            const ownerId = testData.user().id;
            const otherOwnerId = testData.user().id;
            await tx
                .insert(users)
                .values([testData.user({ id: ownerId }), testData.user({ id: otherOwnerId })]);
            const operation = { ownerId, venueId: randomUUID(), operationId: randomUUID(), db: tx };
            const checkQuota: Admission['checkQuota'] = async (context) => {
                if ((await readCount({ ownerId, ...context })) >= 3) throw new Error('No quota');
            };
            const spend = (countsTowardQuota: boolean) =>
                recordAiUsage({
                    userId: ownerId,
                    feature: 'translate',
                    provider: 'openai',
                    model: 'gpt-4o-mini',
                    promptTokens: 2000,
                    completionTokens: 1000,
                    latencyMs: 42,
                    status: 'success',
                    countsTowardQuota,
                    tx
                });

            await spend(true); // Non-menu activity still consumes a unit.
            await expect(
                admitVenueMenuTranslationBatch({ ...operation, rows: 3, checkQuota })
            ).resolves.toEqual({ outcome: 'admitted' });
            const first = await spend(false);
            await expect(
                admitVenueMenuTranslationBatch({ ...operation, rows: 2, checkQuota })
            ).resolves.toEqual({ outcome: 'admitted' });
            const second = await spend(false);
            const currentCount = () => readCount({ ownerId, tx, now: new Date() });

            expect(first.id).not.toBe(second.id);
            for (const batch of [first, second]) {
                expect(batch).toMatchObject({
                    tokensIn: 2000,
                    tokensOut: 1000,
                    countsTowardQuota: false
                });
                expect(batch.costEstimateMicroUsd).toBeGreaterThan(0);
            }
            expect(await currentCount()).toBe(2);
            await admitVenueMenuTranslationBatch({
                ...operation,
                venueId: randomUUID(),
                rows: 1,
                checkQuota
            });
            expect(await currentCount()).toBe(3);
            await expect(
                admitVenueMenuTranslationBatch({
                    ...operation,
                    operationId: randomUUID(),
                    rows: 1,
                    checkQuota
                })
            ).rejects.toThrow('No quota');
            await expect(
                admitVenueMenuTranslationBatch({ ...operation, rows: 1, checkQuota })
            ).resolves.toEqual({ outcome: 'admitted' });
            await admitVenueMenuTranslationBatch({
                ...operation,
                ownerId: otherOwnerId,
                rows: 1,
                checkQuota: async () => {}
            });
            expect(await readCount({ ownerId: otherOwnerId, tx, now: new Date() })).toBe(1);
        });
    });

    it('rejects continuations after the fixed TTL and charges a fresh UUID separately', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const operation = {
                ownerId: owner.id,
                venueId: randomUUID(),
                operationId: randomUUID()
            };
            await tx.insert(venueMenuTranslationOperation).values({
                ...operation,
                rows: 1,
                createdAt: new Date(Date.now() - VENUE_MENU_TRANSLATION_OPERATION_TTL_MS)
            });
            const input = { ...operation, rows: 1, db: tx, checkQuota: async () => {} };

            await expect(admitVenueMenuTranslationBatch(input)).resolves.toEqual({
                outcome: 'expired'
            });
            await expect(
                admitVenueMenuTranslationBatch({ ...input, operationId: randomUUID() })
            ).resolves.toEqual({ outcome: 'admitted' });
            expect(await tx.select().from(venueMenuTranslationOperation)).toHaveLength(2);
        });
    });

    it('serializes concurrent batches and never admits row 61', async () => {
        await withCleanSlate(async (db) => {
            const owner = testData.user();
            await db.insert(users).values(owner);
            let checks = 0;
            const input = {
                ownerId: owner.id,
                venueId: randomUUID(),
                operationId: randomUUID(),
                rows: 3,
                db,
                checkQuota: async () => {
                    checks += 1;
                }
            };

            const outcomes = await Promise.all(
                Array.from({ length: 21 }, () => admitVenueMenuTranslationBatch(input))
            );

            expect(checks).toBe(1);
            expect(outcomes.filter(({ outcome }) => outcome === 'admitted')).toHaveLength(20);
            expect(outcomes.filter(({ outcome }) => outcome === 'row-limit')).toHaveLength(1);
            expect(
                await db
                    .select({ rows: venueMenuTranslationOperation.rows })
                    .from(venueMenuTranslationOperation)
            ).toEqual([{ rows: 60 }]);
        });
    });

    it('does not count a first batch that ended unavailable and charges the retry once', async () => {
        await withTestTransaction(async (tx) => {
            const ownerId = testData.user().id;
            await tx.insert(users).values(testData.user({ id: ownerId }));
            const operation = { ownerId, venueId: randomUUID(), operationId: randomUUID(), db: tx };
            const checkQuota: Admission['checkQuota'] = async () => {};
            const count = () => readCount({ ownerId, tx, now: new Date() });

            await admitVenueMenuTranslationBatch({ ...operation, rows: 3, checkQuota });
            expect(await count()).toBe(1);
            await releaseVenueMenuTranslationBatch({ ...operation, rows: 3 });
            expect(await count()).toBe(0);

            await admitVenueMenuTranslationBatch({ ...operation, rows: 3, checkQuota });
            await admitVenueMenuTranslationBatch({ ...operation, rows: 3, checkQuota });
            expect(await count()).toBe(1);
            await releaseVenueMenuTranslationBatch({ ...operation, rows: 3 });
            expect(await count()).toBe(1); // earlier batch still counts
        });
    });

    it('releases only the receipt of its own owner, listing and operation', async () => {
        await withTestTransaction(async (tx) => {
            const [first, second] = [testData.user(), testData.user()];
            await tx.insert(users).values([first, second]);
            const operationId = randomUUID();
            const [venueA, venueB] = [randomUUID(), randomUUID()];
            const checkQuota: Admission['checkQuota'] = async () => {};
            const admit = (ownerId: string, venueId: string, rows: number) =>
                admitVenueMenuTranslationBatch({
                    ownerId,
                    venueId,
                    operationId,
                    rows,
                    checkQuota,
                    db: tx
                });
            await admit(first.id, venueA, 3);
            await admit(first.id, venueB, 2);
            await admit(second.id, venueA, 1);
            const stored = async () =>
                (await tx.select().from(venueMenuTranslationOperation))
                    .filter(({ ownerId }) => [first.id, second.id].includes(ownerId))
                    .map(({ ownerId, venueId, rows }) => `${ownerId}:${venueId}:${rows}`)
                    .sort();
            const count = (ownerId: string) => readCount({ ownerId, tx, now: new Date() });

            await releaseVenueMenuTranslationBatch({
                ownerId: first.id,
                venueId: venueA,
                operationId,
                rows: 3,
                db: tx
            });

            expect(await stored()).toEqual(
                [`${first.id}:${venueB}:2`, `${second.id}:${venueA}:1`].sort()
            );
            expect(await count(first.id)).toBe(1);
            expect(await count(second.id)).toBe(1);

            await releaseVenueMenuTranslationBatch({
                ownerId: first.id,
                venueId: venueB,
                operationId,
                rows: 1,
                db: tx
            });
            expect(await stored()).toEqual(
                [`${first.id}:${venueB}:1`, `${second.id}:${venueA}:1`].sort()
            );
            expect(await count(first.id)).toBe(1);
        });
    });

    describe('refund against admission in separate transactions', () => {
        const waiters = async () => {
            const { rows } = await getTestPool().query<{ n: number }>(
                `SELECT count(*)::int AS n FROM pg_locks
                 WHERE locktype = 'advisory' AND NOT granted
                   AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
            );
            return rows[0]?.n ?? 0;
        };
        const untilWaiting = async (expected: number) => {
            const deadline = Date.now() + 5000;
            while ((await waiters()) < expected) {
                if (Date.now() > deadline) throw new Error(`Expected ${expected} lock waiter(s)`);
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
        };

        /**
         * A third transaction holds the owner's lock while the refund and the
         * admission queue behind it, one at a time, so the order is known.
         */
        const race = async (order: 'refund-first' | 'admission-first') => {
            let result: { rows: string[]; admission: 'admitted' | 'no-quota' } | undefined;
            await withCleanSlate(async (db) => {
                const owner = testData.user();
                await db.insert(users).values(owner);
                const venueId = randomUUID();
                const refunded = { ownerId: owner.id, venueId, operationId: randomUUID() };
                const incoming = { ownerId: owner.id, venueId, operationId: randomUUID() };
                // One unit available and it is held by `refunded`.
                const checkQuota: Admission['checkQuota'] = async (context) => {
                    if ((await readCount({ ownerId: owner.id, ...context })) >= 1) {
                        throw new Error('No quota');
                    }
                };
                await admitVenueMenuTranslationBatch({
                    ...refunded,
                    rows: 3,
                    db,
                    checkQuota: async () => {}
                });

                let unlock: () => void = () => {};
                const gate = new Promise<void>((resolve) => {
                    unlock = resolve;
                });
                const holder = db.transaction(async (tx) => {
                    await tx.execute(
                        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-menu-translate:${owner.id}`}, 0))`
                    );
                    await gate;
                });
                await new Promise((resolve) => setTimeout(resolve, 100));
                const refund = () => releaseVenueMenuTranslationBatch({ ...refunded, rows: 3, db });
                const admission = () =>
                    admitVenueMenuTranslationBatch({ ...incoming, rows: 3, db, checkQuota }).then(
                        () => 'admitted' as const,
                        () => 'no-quota' as const
                    );
                const first = order === 'refund-first' ? refund() : admission();
                let second: ReturnType<typeof refund> | ReturnType<typeof admission> | undefined;
                let outcomes: unknown[] = [];
                let holderFailure: unknown;
                try {
                    await untilWaiting(1);
                    second = order === 'refund-first' ? admission() : refund();
                    await untilWaiting(2);
                } finally {
                    // Always release the gate and drain what was started, so a failed
                    // wait cannot leave the holder or the queued work hanging the pool.
                    unlock();
                    const settled = await Promise.allSettled([
                        holder,
                        first,
                        ...(second ? [second] : [])
                    ]);
                    if (settled[0]?.status === 'rejected') holderFailure = settled[0].reason;
                    outcomes = settled
                        .slice(1)
                        .map((entry) => (entry.status === 'fulfilled' ? entry.value : undefined));
                }
                if (holderFailure) throw holderFailure;
                const admitted = outcomes.find((value) => typeof value === 'string');
                result = {
                    admission: admitted as 'admitted' | 'no-quota',
                    rows: (await db.select().from(venueMenuTranslationOperation))
                        .map(
                            ({ operationId, rows }) =>
                                `${operationId === incoming.operationId ? 'incoming' : 'refunded'}:${rows}`
                        )
                        .sort()
                };
            });
            return result;
        };

        it('re-checks quota after the last receipt disappears when the refund goes first', async () => {
            await expect(race('refund-first')).resolves.toEqual({
                admission: 'admitted',
                rows: ['incoming:3']
            });
        });

        it('rejects the admission that saw the receipt when it goes before the refund', async () => {
            await expect(race('admission-first')).resolves.toEqual({
                admission: 'no-quota',
                rows: []
            });
        });
    });
});
