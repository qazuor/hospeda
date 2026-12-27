/** Shared seeds and requests of the commercial proposal route tests (HOS-3250). */
import { randomUUID } from 'node:crypto';
import {
    addonProducts,
    addons,
    addonVersionLimits,
    addonVersions,
    billingOptions,
    eq,
    getDb,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { initApp } from '../../../src/app';

export const proposalsPath = '/api/v1/admin/commercial-proposals';

/** 23:30 of 16 March in Argentina. */
export const NOW = new Date('2026-03-17T02:30:00.000Z');

/** Prices no other number of a response can collide with. */
export const PLAN_PRICE = 987_654_321;
export const ADDON_PRICE = 876_543_219;

export const PROPOSAL_PERMISSIONS = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
];

export function createProposalApp() {
    return initApp({ clock: { now: () => new Date(NOW) } });
}

/** Headers of a mock actor; without input, of a guest. */
export function proposalHeaders(input?: {
    readonly id: string;
    readonly permissions?: readonly PermissionEnum[];
}): Record<string, string> {
    const base = { 'content-type': 'application/json', 'user-agent': 'vitest' };
    if (!input) return base;
    return {
        ...base,
        'x-mock-actor-id': input.id,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(input.permissions ?? PROPOSAL_PERMISSIONS)
    };
}

export async function seedStaff(input: { readonly deletedAt?: Date } = {}): Promise<string> {
    const [user] = await getDb()
        .insert(users)
        .values({
            email: `proposal-${randomUUID()}@example.test`,
            displayName: 'Proposal staff',
            emailVerified: true,
            lifecycleState: 'ACTIVE',
            ...input
        })
        .returning({ id: users.id });
    if (!user) throw new Error('user fixture missing');
    return user.id;
}

/** One quotable plan version with a price, and one add-on sold at a price. */
export async function seedCatalog() {
    const db = getDb();
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: 'accommodation',
            slug: `proposal-api-${randomUUID()}`,
            name: 'Proposal API plan'
        })
        .returning();
    if (!plan) throw new Error('plan fixture missing');
    // A version and its grants are only writable in one transaction.
    const version = await db.transaction(async (tx) => {
        const [row] = await tx
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical: 'accommodation',
                rank: 600_000_000 + Math.floor(Math.random() * 1_000_000),
                sellable: true,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning();
        if (!row) throw new Error('version fixture missing');
        await tx.insert(planVersionEntitlements).values([
            { planVersionId: row.id, key: 'publish_accommodations' },
            { planVersionId: row.id, key: 'view_basic_stats' }
        ]);
        await tx
            .insert(planVersionLimits)
            .values({ planVersionId: row.id, key: 'max_accommodations', value: 3 });
        return row;
    });
    await db.insert(billingOptions).values({
        planVersionId: version.id,
        cycle: 'monthly',
        amount: PLAN_PRICE,
        currency: 'ARS'
    });
    const [addon] = await db
        .insert(addons)
        .values({ slug: `proposal-api-${randomUUID()}`, name: 'Proposal API addon' })
        .returning();
    if (!addon) throw new Error('addon fixture missing');
    const addonVersion = await db.transaction(async (tx) => {
        const [row] = await tx
            .insert(addonVersions)
            .values({
                addonId: addon.id,
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scopeType: 'LISTING'
            })
            .returning();
        if (!row) throw new Error('addon version fixture missing');
        await tx.insert(addonVersionLimits).values({
            addonVersionId: row.id,
            key: 'max_photos_per_accommodation',
            value: 20
        });
        await tx.insert(addonProducts).values({
            versionId: row.id,
            addonId: addon.id,
            price: ADDON_PRICE,
            currency: 'ARS',
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['accommodation']
        });
        return row;
    });

    return {
        planId: plan.id,
        planVersionId: version.id,
        addonVersionId: addonVersion.id,
        /** Catalog rows are immutable: retire them so later files do not see them. */
        async retire(): Promise<void> {
            await db
                .update(planVersions)
                .set({ current: false })
                .where(eq(planVersions.id, version.id));
            await db
                .update(addonProducts)
                .set({ retiredAt: new Date() })
                .where(eq(addonProducts.versionId, addonVersion.id));
        }
    };
}

/** A valid draft body on the seeded plan. */
export function draftBody(
    planVersionId: string,
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> {
    return {
        recipientName: 'Zulema Quiroga',
        recipientEmail: 'zulema@example.test',
        recipientCompany: null,
        locale: 'es',
        lines: [
            {
                vertical: 'accommodation',
                planVersionId,
                entitlements: [{ key: 'publish_accommodations', quota: null }],
                limits: [{ key: 'max_accommodations', value: 4 }],
                complements: []
            }
        ],
        items: [],
        amountMinor: 2_500_000,
        cycle: 'monthly',
        paymentMethod: 'MANUAL',
        validityDays: 30,
        conditions: 'current',
        ...overrides
    };
}
