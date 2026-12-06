/**
 * Builds the body of `GET /api/v1/integrations/catalog` (HOS-2780 spec 7.10,
 * contract v1 "Catálogo de planes y precios") and its ETag.
 *
 * - Plans: `readSellablePlans` (the reader behind the public catalog) per vertical;
 *   a vertical that sells nothing appears with `plans: []`.
 * - `trialDays`: the current version of the vertical's `role='trial'` plan, or null
 *   when the vertical's activation event is null (partner) or it has no trial plan.
 * - Addons: every addon product with `retired_at IS NULL`.
 * - ETag: SHA-256 of the canonical JSON of the body WITHOUT `generatedAt`, so it only
 *   changes when the catalog does.
 *
 * @module routes/integration-machine/integration-catalog
 */

import { createHash } from 'node:crypto';
import { addonProducts, addons, asc, eq, getDb, isNull } from '@repo/db';
import {
    BILLING_CYCLE_MONTHS,
    type IntegrationCatalog,
    IntegrationCatalogSchema,
    VERTICAL_ACTIVATION_EVENT_BY_VERTICAL,
    VerticalEnum
} from '@repo/schemas';
import {
    readCurrentTrialPlanDays,
    readSellablePlans
} from '../plan-catalog/public/read-sellable-catalog';

/** Order the verticals appear in. */
const CATALOG_VERTICALS: readonly VerticalEnum[] = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE,
    VerticalEnum.TOURIST,
    VerticalEnum.PARTNER
];

function cycleMonths(cycle: string): number {
    const months = (BILLING_CYCLE_MONTHS as Readonly<Record<string, number>>)[cycle];
    if (months === undefined) throw new Error(`Unknown billing cycle ${cycle}`);
    return months;
}

async function readVertical(vertical: VerticalEnum) {
    const [plans, trialPlanDays] = await Promise.all([
        readSellablePlans({ vertical }),
        VERTICAL_ACTIVATION_EVENT_BY_VERTICAL[vertical] === null
            ? Promise.resolve(null)
            : readCurrentTrialPlanDays({ vertical })
    ]);
    return {
        vertical,
        trialDays: trialPlanDays,
        plans: plans.map((plan) => ({
            planId: plan.planId,
            planSlug: plan.slug,
            planName: plan.name,
            planVersionId: plan.planVersionId,
            rank: plan.rank,
            options: plan.billingOptions.map((option) => ({
                billingOptionId: option.id,
                billingCycle: option.cycle,
                cycleMonths: cycleMonths(option.cycle),
                amountMinor: option.amount,
                currency: option.currency
            }))
        }))
    };
}

async function readAddons() {
    const rows = await getDb()
        .select({
            addonId: addonProducts.addonId,
            productId: addonProducts.id,
            slug: addons.slug,
            name: addons.name,
            chargeKind: addonProducts.chargeKind,
            cycle: addonProducts.cycle,
            price: addonProducts.price,
            currency: addonProducts.currency,
            compatibleVerticals: addonProducts.compatibleVerticals
        })
        .from(addonProducts)
        .innerJoin(addons, eq(addons.id, addonProducts.addonId))
        .where(isNull(addonProducts.retiredAt))
        .orderBy(asc(addons.slug), asc(addonProducts.id));
    return rows.map((row) => ({
        addonId: row.addonId,
        slug: row.slug,
        name: row.name,
        chargeKind: row.chargeKind,
        cycle: row.cycle,
        priceMinor: row.price,
        currency: row.currency,
        compatibleVerticals: [...row.compatibleVerticals]
    }));
}

/** JSON with object keys sorted at every level: one byte string per value. */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

/**
 * The strong ETag of a catalog: SHA-256 of its canonical JSON without `generatedAt`.
 *
 * @param input - `{ catalog }`.
 * @returns The quoted ETag.
 */
export function integrationCatalogEtag(input: { readonly catalog: IntegrationCatalog }): string {
    const { generatedAt: _generatedAt, ...rest } = input.catalog;
    return `"${createHash('sha256').update(canonicalJson(rest)).digest('hex')}"`;
}

/**
 * Reads the integration catalog and validates it against the contract schema.
 *
 * @param input - `{ now }`, the instant written as `generatedAt`.
 * @returns The catalog and its ETag.
 * @throws ZodError when a stored value breaks the contract (a bug, never a client error).
 */
export async function buildIntegrationCatalog(input: {
    readonly now: Date;
}): Promise<{ readonly catalog: IntegrationCatalog; readonly etag: string }> {
    const [verticals, addonRows] = await Promise.all([
        Promise.all(CATALOG_VERTICALS.map(readVertical)),
        readAddons()
    ]);
    const catalog = IntegrationCatalogSchema.parse({
        generatedAt: input.now.toISOString(),
        verticals,
        addons: addonRows
    });
    return { catalog, etag: integrationCatalogEtag({ catalog }) };
}

/**
 * Whether an `If-None-Match` header matches an ETag (`*`, a list, weak or strong).
 *
 * @param input - The header value and the current ETag.
 * @returns True when a 304 applies.
 */
export function ifNoneMatchMatches(input: {
    readonly header: string | undefined;
    readonly etag: string;
}): boolean {
    if (!input.header) return false;
    return input.header
        .split(',')
        .map((tag) => tag.trim().replace(/^W\//, ''))
        .some((tag) => tag === '*' || tag === input.etag);
}
