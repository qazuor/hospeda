import { randomUUID } from 'node:crypto';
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
import { closeTestPool, testData, withCleanSlate, withTestTransaction } from './helpers.ts';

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
});
