import { type DrizzleClient, eq, planVersions, subscriptions, users } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readMoneySubscriptions } from '../../../src/services/billing/insights/read-money-subscriptions.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedInsightsPrincipal, seedInsightsPrincipals } from './support/insights-fixtures.js';

afterAll(closeServiceTestPool);

type Row = Awaited<ReturnType<typeof readMoneySubscriptions>>[number];

const ACTIVE = ['ACTIVE'] as const;

/**
 * Reads the population of the rows a test seeds. Other files of this worker commit
 * subscriptions to the same database, so the ones already there are left out. Call it
 * before seeding.
 */
async function trackSeededPopulation(tx: DrizzleClient) {
    const existing = await tx.select({ id: subscriptions.id }).from(subscriptions);
    const existingIds = new Set(existing.map((row) => row.id));
    return async (
        input: Omit<Parameters<typeof readMoneySubscriptions>[0], 'executor'>
    ): Promise<readonly Row[]> => {
        const rows = await readMoneySubscriptions({ ...input, executor: tx });
        return rows.filter((row) => !existingIds.has(row.id));
    };
}

/** One assertion-friendly lookup by subscription id. */
function byId(rows: readonly Row[], id: string): Row {
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`subscription ${id} missing from the money population`);
    return row;
}

describe('AC-F7a-1.5: internal accounts stay out of the money population', () => {
    it('leaves an internal account out by default', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const internal = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            await tx
                .update(users)
                .set({ isInternalAccount: true })
                .where(eq(users.id, internal.userId));
            const regular = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });

            const rows = await readSeeded({ statuses: [...ACTIVE] });

            expect(rows.map((row) => row.id).sort()).toEqual([regular.id].sort());
        });
    });

    it('returns the internal row marked when includeInternal is true', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const internal = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            await tx
                .update(users)
                .set({ isInternalAccount: true })
                .where(eq(users.id, internal.userId));
            const regular = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });

            const rows = await readSeeded({
                statuses: [...ACTIVE],
                includeInternal: true
            });

            expect(rows.map((row) => row.id).sort()).toEqual([internal.id, regular.id].sort());
            const marked = byId(rows, internal.id);
            expect(marked.internal).toBe(true);
            expect(marked.userId).toBe(internal.userId);
            const [version] = await tx
                .select({ planId: planVersions.planId })
                .from(planVersions)
                .where(eq(planVersions.id, internal.planVersionId));
            if (!version) throw new Error('plan version missing');
            expect(marked.planId).toBe(version.planId);
            expect(marked.plan).toBe('Coverage plan');
            expect(byId(rows, regular.id).internal).toBe(false);
        });
    });
});

describe('AC-F7a population filters', () => {
    it('leaves tombstones out even when they have a payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const live = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            await tx.insert(subscriptions).values({
                userId: live.userId,
                vertical: 'accommodation',
                class: 'LAPIDA',
                status: 'CANCELLED'
            });

            const rows = await readSeeded({
                statuses: ['ACTIVE', 'CANCELLED']
            });

            expect(rows.map((row) => row.id)).toEqual([live.id]);
            expect(rows.every((row) => row.class !== 'LAPIDA')).toBe(true);
        });
    });

    it('counts a deleted account with a live subscription', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const principal = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            await tx
                .update(users)
                .set({ deletedAt: new Date('2026-09-01T00:00:00.000Z') })
                .where(eq(users.id, principal.userId));

            const rows = await readSeeded({ statuses: [...ACTIVE] });

            expect(rows.map((row) => row.id)).toEqual([principal.id]);
        });
    });
});

describe('AC-F7a-1.6: an open succession counts only the new side', () => {
    it('keeps the ACTIVE successor and drops the still-alive predecessor', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const predecessor = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            const successors = await seedInsightsPrincipals(tx, {
                like: predecessor,
                count: 1
            });
            const successor = successors[0];
            if (!successor) throw new Error('successor missing');
            await tx
                .update(subscriptions)
                .set({ succeedsId: predecessor.id })
                .where(eq(subscriptions.id, successor.id));

            const rows = await readSeeded({ statuses: [...ACTIVE] });

            expect(rows.map((row) => row.id).sort()).toEqual([successor.id].sort());
        });
    });

    it('keeps the predecessor back when the successor charges in grace', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const predecessor = await seedInsightsPrincipal(tx, { status: 'ACTIVE' });
            const successors = await seedInsightsPrincipals(tx, {
                like: predecessor,
                count: 1
            });
            const successor = successors[0];
            if (!successor) throw new Error('successor missing');
            await tx
                .update(subscriptions)
                .set({ succeedsId: predecessor.id, status: 'GRACE_PERIOD' })
                .where(eq(subscriptions.id, successor.id));

            const rows = await readSeeded({
                statuses: ['ACTIVE', 'GRACE_PERIOD']
            });

            expect(rows.map((row) => row.id)).toEqual([successor.id]);
        });
    });

    it('brings the old side back once the succession closed', async () => {
        await withServiceTestTransaction(async (tx) => {
            const readSeeded = await trackSeededPopulation(tx);
            const predecessor = await seedInsightsPrincipal(tx, { status: 'CANCELLED' });
            const successors = await seedInsightsPrincipals(tx, {
                like: predecessor,
                count: 1
            });
            const successor = successors[0];
            if (!successor) throw new Error('successor missing');
            await tx
                .update(subscriptions)
                .set({ succeededById: successor.id, succeededAt: new Date() })
                .where(eq(subscriptions.id, predecessor.id));
            await tx
                .update(subscriptions)
                .set({ succeedsId: null })
                .where(eq(subscriptions.id, successor.id));

            const rows = await readSeeded({
                statuses: ['ACTIVE', 'CANCELLED']
            });

            expect(rows.map((row) => row.id).sort()).toEqual([predecessor.id, successor.id].sort());
        });
    });
});
