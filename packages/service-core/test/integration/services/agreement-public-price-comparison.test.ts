/**
 * HOS-4561 (AC-19.6): the continuation preview claims a higher public price only with a complete,
 * strictly greater quote of equivalent public plans.
 */
import { randomUUID } from 'node:crypto';
import * as db from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAgreementContinuationPreview } from '../../../src/services/billing/agreement/agreement-continuation-preview.service.js';
import { quoteAgreementPublicComparison } from '../../../src/services/billing/agreement/agreement-public-price-comparison.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

const ROLLBACK = new Error('rollback');
beforeAll(seedBillingDeadlines);
afterAll(closeServiceTestPool);

type Tx = db.DrizzleClient;
const short = () => randomUUID().slice(0, 8);

/** Runs in a transaction that is always rolled back: the catalog stays untouched. */
async function rolledBack(run: (tx: Tx) => Promise<void>) {
    await expect(
        getServiceTestDb().transaction(async (tx) => {
            await run(tx as unknown as Tx);
            throw ROLLBACK;
        })
    ).rejects.toBe(ROLLBACK);
}

interface Benefits {
    readonly limit?: number;
    readonly quota?: number | null;
    readonly vip?: boolean;
    /** A benefit granted without a quota, on top of the quota one. */
    readonly flag?: boolean;
}

async function catalogKeys(tx: Tx) {
    const rows = await tx.select().from(db.catalogKeys);
    const [first, second, third] = rows;
    if (!first || !second || !third) throw new Error('The catalog keys are migrated');
    return { entitlement: first.key, limit: second.key, flag: third.key };
}

async function version(
    tx: Tx,
    input: {
        vertical: string;
        planId: string;
        visibility: 'PUBLIC' | 'PRIVATE';
        rank: number;
        benefits: Benefits;
        sellable?: boolean;
    }
) {
    const { vertical, planId, visibility, rank, benefits, sellable = true } = input;
    const [row] = await tx
        .insert(db.planVersions)
        .values({
            planId,
            vertical,
            visibility,
            rank,
            sellable,
            current: true,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: benefits.vip ?? false
        })
        .returning();
    if (!row) throw new Error('No version');
    const keys = await catalogKeys(tx);
    const quota = benefits.quota === undefined ? 3 : benefits.quota;
    await tx.insert(db.planVersionEntitlements).values({
        planVersionId: row.id,
        key: keys.entitlement,
        planQuota: quota,
        trialQuota: quota
    });
    if (benefits.flag)
        await tx.insert(db.planVersionEntitlements).values({
            planVersionId: row.id,
            key: keys.flag,
            planQuota: null,
            trialQuota: null
        });
    await tx
        .insert(db.planVersionLimits)
        .values({ planVersionId: row.id, key: keys.limit, value: benefits.limit ?? 10 });
    return row.id;
}

/** A public plan on sale and the private plan derived from it. */
async function pair(
    tx: Tx,
    vertical: string,
    rank: number,
    options: {
        price?: number | null;
        cycle?: string;
        own?: Benefits;
        published?: Benefits;
        sellable?: boolean;
    } = {}
) {
    const slug = short();
    const [origin] = await tx
        .insert(db.plans)
        .values({ vertical, slug: `pub-${slug}`, name: 'Public' })
        .returning();
    if (!origin) throw new Error('No plan');
    const publicVersionId = await version(tx, {
        vertical,
        planId: origin.id,
        visibility: 'PUBLIC',
        rank,
        benefits: options.published ?? {},
        sellable: options.sellable
    });
    const price = options.price === undefined ? 100_000 : options.price;
    if (price !== null)
        await tx.insert(db.billingOptions).values({
            planVersionId: publicVersionId,
            cycle: options.cycle ?? 'monthly',
            amount: price,
            currency: 'ARS'
        });
    const [own] = await tx
        .insert(db.plans)
        .values({
            vertical,
            slug: `prv-${slug}`,
            name: 'Private',
            visibility: 'PRIVATE',
            originPlanId: origin.id
        })
        .returning();
    if (!own) throw new Error('No private plan');
    const planVersionId = await version(tx, {
        vertical,
        planId: own.id,
        visibility: 'PRIVATE',
        rank,
        benefits: options.own ?? {}
    });
    return { line: { vertical, planVersionId }, publicVersionId };
}

/** A complement of the private version, optionally sold to the public. */
async function complement(
    tx: Tx,
    planVersionId: string,
    sale?: { price: number; cycle?: string; verticals?: string[]; retired?: boolean }
) {
    const [addon] = await tx
        .insert(db.addons)
        .values({ slug: `cmp-${short()}`, name: 'Extra' })
        .returning();
    if (!addon) throw new Error('No addon');
    const [addonVersion] = await tx
        .insert(db.addonVersions)
        .values({ addonId: addon.id, validity: 'WHILE_SUBSCRIPTION_ALIVE', scopeType: 'LISTING' })
        .returning();
    if (!addonVersion) throw new Error('No addon version');
    await tx
        .insert(db.privatePlanComplements)
        .values({ planVersionId, addonVersionId: addonVersion.id, quantity: 2 });
    if (sale)
        await tx.insert(db.addonProducts).values({
            versionId: addonVersion.id,
            addonId: addon.id,
            price: sale.price,
            currency: 'ARS',
            chargeKind: 'PERIODICO',
            cycle: sale.cycle ?? 'monthly',
            compatibleVerticals: sale.verticals ?? ['accommodation'],
            retiredAt: sale.retired ? new Date('2026-12-01T00:00:00Z') : null
        });
}

const quote = (
    tx: Tx,
    lines: { vertical: string; planVersionId: string }[],
    over: { amountMinor?: number; currency?: string; cycle?: string; items?: unknown[] } = {}
) =>
    quoteAgreementPublicComparison({
        tx,
        lines,
        items: over.items ?? [],
        amountMinor: over.amountMinor ?? 150_000,
        currency: over.currency ?? 'ARS',
        cycle: over.cycle ?? 'monthly'
    });

describe('quoteAgreementPublicComparison', () => {
    it.each([
        [150_000, { differenceMinor: 50_000, currency: 'ARS', cycle: 'monthly' }],
        [199_999, { differenceMinor: 1, currency: 'ARS', cycle: 'monthly' }],
        [200_000, null],
        [250_000, null]
    ])('compares two verticals with an offer of %i', async (amountMinor, expected) => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901);
            const v = await pair(tx, 'venue', 902);

            expect(await quote(tx, [a.line, v.line], { amountMinor })).toEqual(expected);
        });
    });

    it('adds the recurring price of every complement, by quantity', async () => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901);
            await complement(tx, a.line.planVersionId, { price: 40_000 });

            expect(await quote(tx, [a.line])).toMatchObject({ differenceMinor: 30_000 });
        });
    });

    it.each([
        ['is not sold', undefined],
        ['is sold in another cycle', { price: 900_000, cycle: 'annual' }],
        ['is sold for another vertical', { price: 900_000, verticals: ['venue'] }],
        ['was retired', { price: 900_000, retired: true }]
    ])('gives no quote when a complement %s', async (_case, sale) => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901, { price: 900_000 });
            await complement(tx, a.line.planVersionId, sale);

            expect(await quote(tx, [a.line])).toBeNull();
        });
    });

    it.each([
        ['a vertical has no price', { price: null }],
        ['a price is in another cycle', { cycle: 'annual' }],
        ['a public plan is off sale', { sellable: false }],
        ['a public plan grants another limit', { published: { limit: 9 } }],
        ['a public plan grants another quota', { published: { quota: 4 } }],
        ['a public plan differs in tourist VIP', { published: { vip: true } }]
    ] as const)('gives no quote when %s', async (_case, options) => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901, { price: 900_000 });
            const v = await pair(tx, 'venue', 902, { price: 900_000, ...options });

            expect(await quote(tx, [a.line, v.line])).toBeNull();
        });
    });

    it.each([
        ['lacks a benefit without quota', { own: { flag: true } }],
        ['adds a benefit without quota', { published: { flag: true } }]
    ] as const)('gives no quote when the public plan %s', async (_case, options) => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901, { price: 900_000, ...options });

            expect(await quote(tx, [a.line])).toBeNull();
        });
    });

    it('quotes when both plans grant the same benefit without quota', async () => {
        await rolledBack(async (tx) => {
            const benefits = { own: { flag: true }, published: { flag: true } };
            const a = await pair(tx, 'accommodation', 901, { price: 900_000, ...benefits });

            expect(await quote(tx, [a.line])).not.toBeNull();
        });
    });

    it.each([
        ['a free item', { items: ['Sesión de fotos'] }],
        ['another currency', { currency: 'USD' }],
        ['another cycle', { cycle: 'annual' }]
    ])('gives no quote for an offer with %s', async (_case, over) => {
        await rolledBack(async (tx) => {
            const a = await pair(tx, 'accommodation', 901, { price: 900_000 });

            expect(await quote(tx, [a.line], over)).toBeNull();
        });
    });

    it('never counts tourist twice when another public plan already includes it', async () => {
        await rolledBack(async (tx) => {
            const vip = { price: 900_000, own: { vip: true }, published: { vip: true } };
            const a = await pair(tx, 'accommodation', 901, vip);
            const t = await pair(tx, 'tourist', 903);

            expect(await quote(tx, [a.line])).not.toBeNull();
            expect(await quote(tx, [a.line, t.line])).toBeNull();
        });
    });
});

describe('the continuation preview', () => {
    async function offered(tx: Tx) {
        const a = await pair(tx, 'accommodation', 901);
        const userId = randomUUID();
        await tx.insert(db.users).values({
            id: userId,
            name: 'Quote',
            email: `${userId}@quote.test`
        } as typeof db.users.$inferInsert);
        const { agreementId, versionId } = await db.agreementModel.insertOffer({
            tx,
            customerUserId: userId,
            tradeName: 'Casa',
            internalNotes: null,
            createdBy: userId,
            now: new Date('2026-12-26T12:00:00Z'),
            terms: {
                paymentMethod: 'CARD',
                cycle: 'monthly',
                amountMinor: 60_000,
                currency: 'ARS',
                graceDays: 10,
                lines: [a.line],
                items: []
            }
        } as Parameters<typeof db.agreementModel.insertOffer>[0]);
        return { userId, agreementId, versionId, now: new Date('2026-12-26T13:00:00Z'), tx };
    }

    it('carries the comparison of the offered version', async () => {
        await rolledBack(async (tx) => {
            const input = await offered(tx);

            expect((await readAgreementContinuationPreview(input)).comparison).toEqual({
                differenceMinor: 40_000,
                currency: 'ARS',
                cycle: 'monthly'
            });
        });
    });

    it('still answers, without a claim, when quoting fails', async () => {
        await rolledBack(async (tx) => {
            const input = await offered(tx);
            const spy = vi
                .spyOn(db.planCatalogModel, 'findSellableCurrentVersions')
                .mockRejectedValueOnce(new Error('catalog down'));

            const preview = await readAgreementContinuationPreview(input);

            expect(preview.comparison).toBeNull();
            expect(preview.billingConsequences).toContain('PUBLIC_PRICES_APPLY');
            expect(spy).toHaveBeenCalled();
            spy.mockRestore();
        });
    });
});
