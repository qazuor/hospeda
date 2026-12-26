/** Catalog fixtures of the private plan writers (HOS-2211), in the worker database. */
import {
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    addonVersions,
    asc,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    privatePlanComplements
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { getServiceTestDb } from '../helpers.js';

export const agreementActor = () => ({
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
});

export const uniqueSlug = () => `pp-${crypto.randomUUID().slice(0, 12)}`;

const randomRank = () => 1_000_000 + Math.floor(Math.random() * 900_000_000);

type Entitlement = { key: string; planQuota?: number; trialQuota?: number };
type Limit = { key: string; value: number };

/** Entitlements of the default base: one boolean, one capability, one metered. */
export const BASE_ENTITLEMENTS: readonly Entitlement[] = [
    { key: 'manage_venue_events' },
    { key: 'publish_venue' },
    { key: 'respond_reviews', planQuota: 4, trialQuota: 3 }
];
export const BASE_LIMITS: readonly Limit[] = [
    { key: 'max_photos_per_venue', value: 10 },
    { key: 'max_venue_active_events', value: 2 }
];

/** A public venue plan with one version carrying trial, pause and metered values. */
export async function seedBasePlan(
    input: {
        readonly role?: string | null;
        readonly entitlements?: readonly Entitlement[];
        readonly limits?: readonly Limit[];
    } = {}
) {
    const planId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const entitlements = input.entitlements ?? BASE_ENTITLEMENTS;
    const limits = input.limits ?? BASE_LIMITS;
    await getServiceTestDb().transaction(async (tx) => {
        await tx.insert(plans).values({
            id: planId,
            vertical: VerticalEnum.VENUE,
            slug: uniqueSlug(),
            name: 'Public base',
            description: 'Base description',
            pricingOrder: 7,
            role: input.role ?? null
        });
        await tx.insert(planVersions).values({
            id: versionId,
            planId,
            vertical: VerticalEnum.VENUE,
            rank: randomRank(),
            sellable: input.role == null,
            current: true,
            graceDays: 6,
            trialDays: 10,
            allowsPause: true,
            paymentMethods: ['CARD', 'MANUAL']
        });
        if (entitlements.length > 0) {
            await tx
                .insert(planVersionEntitlements)
                .values(entitlements.map((row) => ({ ...row, planVersionId: versionId })));
        }
        if (limits.length > 0) {
            await tx
                .insert(planVersionLimits)
                .values(limits.map((row) => ({ ...row, planVersionId: versionId })));
        }
    });
    return { planId, versionId };
}

/** An add-on version on sale for venues, unless told otherwise. */
export async function seedAddon(
    input: {
        readonly scopeType?: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
        readonly entitlements?: readonly string[];
        readonly limits?: readonly Limit[];
        readonly verticals?: readonly string[];
        readonly retired?: boolean;
        readonly onSale?: boolean;
    } = {}
) {
    const addonId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const slug = uniqueSlug();
    const version = {
        addonId,
        validity: 'WHILE_SUBSCRIPTION_ALIVE' as const,
        scopeType: input.scopeType ?? ('LISTING' as const)
    };
    await getServiceTestDb().transaction(async (tx) => {
        await tx.insert(addons).values({ id: addonId, slug, name: `Add-on ${slug}` });
        await tx.insert(addonVersions).values({ ...version, id: versionId });
        const keys = input.entitlements ?? [];
        if (keys.length > 0) {
            await tx
                .insert(addonVersionEntitlements)
                .values(keys.map((key) => ({ key, addonVersionId: versionId })));
        }
        const limits = input.limits ?? [];
        if (limits.length > 0) {
            await tx
                .insert(addonVersionLimits)
                .values(limits.map((row) => ({ ...row, addonVersionId: versionId })));
        }
        // "Not on sale": the product sells a later version of the same add-on.
        let soldVersionId = versionId;
        if (input.onSale === false) {
            soldVersionId = crypto.randomUUID();
            await tx.insert(addonVersions).values({ ...version, id: soldVersionId });
        }
        await tx.insert(addonProducts).values({
            addonId,
            versionId: soldVersionId,
            price: 1000,
            currency: 'ARS',
            chargeKind: 'UNA_VEZ',
            cycle: null,
            compatibleVerticals: [...(input.verticals ?? [VerticalEnum.VENUE])],
            retiredAt: input.retired ? new Date() : null
        });
    });
    return { addonId, versionId, slug };
}

/** A create body that copies the default base unchanged. */
export function createInput(basePlanVersionId: string) {
    return {
        vertical: VerticalEnum.VENUE,
        name: 'Hotel group',
        slug: uniqueSlug(),
        basePlanVersionId,
        entitlements: [
            { key: 'manage_venue_events' },
            { key: 'publish_venue' },
            { key: 'respond_reviews', planQuota: 8 }
        ],
        limits: BASE_LIMITS.map((row) => ({ ...row })),
        inheritsTouristVip: false,
        complements: [] as { addonVersionId: string; quantity: number }[]
    };
}

/** Everything a version stores, ordered by key, without ids or timestamps. */
export async function readStoredVersion(planVersionId: string) {
    const db = getServiceTestDb();
    const [version] = await db
        .select()
        .from(planVersions)
        .where(eq(planVersions.id, planVersionId));
    const entitlements = await db
        .select({
            key: planVersionEntitlements.key,
            planQuota: planVersionEntitlements.planQuota,
            trialQuota: planVersionEntitlements.trialQuota
        })
        .from(planVersionEntitlements)
        .where(eq(planVersionEntitlements.planVersionId, planVersionId))
        .orderBy(asc(planVersionEntitlements.key));
    const limits = await db
        .select({ key: planVersionLimits.key, value: planVersionLimits.value })
        .from(planVersionLimits)
        .where(eq(planVersionLimits.planVersionId, planVersionId))
        .orderBy(asc(planVersionLimits.key));
    const complements = await db
        .select({
            addonVersionId: privatePlanComplements.addonVersionId,
            quantity: privatePlanComplements.quantity
        })
        .from(privatePlanComplements)
        .where(eq(privatePlanComplements.planVersionId, planVersionId))
        .orderBy(asc(privatePlanComplements.addonVersionId));
    return { version, entitlements, limits, complements };
}
