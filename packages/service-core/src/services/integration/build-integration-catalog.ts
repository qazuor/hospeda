/**
 * Builds the body of `GET /api/v1/integrations/catalog` (HOS-2780 spec 7.10,
 * contract v1 "Catálogo de planes y precios") and its ETag.
 *
 * - Plans: the sellable current plans per vertical, read through a port (the reader
 *   behind the public catalog lives in apps/api); a vertical that sells nothing
 *   appears with `plans: []`. Only `PUBLIC` plans are listed, whatever the reader
 *   returns: a private plan belongs to one customer's agreement (HOS-3438).
 * - `trialDays`: the current version of the vertical's `role='trial'` plan, or null
 *   when the vertical's activation event is null (partner) or it has no trial plan.
 * - Addons: every addon product with `retired_at IS NULL`.
 * - ETag: SHA-256 of the canonical JSON of the body WITHOUT `generatedAt`, so it only
 *   changes when the catalog does.
 */

import { createHash } from 'node:crypto';
import { type IntegrationCatalogModel, integrationCatalogModel } from '@repo/db';
import {
    BILLING_CYCLE_MONTHS,
    type IntegrationCatalog,
    IntegrationCatalogSchema,
    VERTICAL_ACTIVATION_EVENT_BY_VERTICAL,
    VerticalEnum
} from '@repo/schemas';

/** Order the verticals appear in. */
const CATALOG_VERTICALS: readonly VerticalEnum[] = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE,
    VerticalEnum.TOURIST,
    VerticalEnum.PARTNER
];

/** A sellable plan, as the catalog port returns it (the fields the catalog uses). */
export interface IntegrationCatalogSellablePlan {
    readonly planId: string;
    readonly planVersionId: string;
    readonly slug: string;
    readonly name: string;
    readonly rank: number;
    /** `plan.visibility`; anything but `PUBLIC` is left out of the catalog. */
    readonly visibility: string;
    readonly billingOptions: readonly {
        readonly id: string;
        readonly cycle: string;
        readonly amount: number;
        readonly currency: string;
    }[];
}

/** The plan readers the catalog needs; apps/api provides them. */
export interface IntegrationCatalogPlanReaders {
    readonly readSellablePlans: (input: {
        readonly vertical: string;
    }) => Promise<readonly IntegrationCatalogSellablePlan[]>;
    readonly readCurrentTrialPlanDays: (input: {
        readonly vertical: string;
    }) => Promise<number | null>;
}

function cycleMonths(cycle: string): number {
    const months = (BILLING_CYCLE_MONTHS as Readonly<Record<string, number>>)[cycle];
    if (months === undefined) throw new Error(`Unknown billing cycle ${cycle}`);
    return months;
}

async function readVertical(input: {
    readonly vertical: VerticalEnum;
    readonly readers: IntegrationCatalogPlanReaders;
}) {
    const { vertical, readers } = input;
    const [plans, trialPlanDays] = await Promise.all([
        readers.readSellablePlans({ vertical }),
        VERTICAL_ACTIVATION_EVENT_BY_VERTICAL[vertical] === null
            ? Promise.resolve(null)
            : readers.readCurrentTrialPlanDays({ vertical })
    ]);
    return {
        vertical,
        trialDays: trialPlanDays,
        plans: plans
            .filter(({ visibility }) => visibility === 'PUBLIC')
            .map((plan) => ({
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

async function readAddons(input: { readonly catalogModel: IntegrationCatalogModel }) {
    const rows = await input.catalogModel.listLiveAddonProducts();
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

/**
 * JSON with object keys sorted at every level: one byte string per value.
 *
 * @param value - Any JSON-serialisable value.
 * @returns Its canonical JSON.
 */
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
 * @param input - `now` (written as `generatedAt`), the plan readers and an optional catalog model.
 * @returns The catalog and its ETag.
 * @throws ZodError when a stored value breaks the contract (a bug, never a client error).
 */
export async function buildIntegrationCatalog(input: {
    readonly now: Date;
    readonly readers: IntegrationCatalogPlanReaders;
    readonly catalogModel?: IntegrationCatalogModel;
}): Promise<{ readonly catalog: IntegrationCatalog; readonly etag: string }> {
    const [verticals, addonRows] = await Promise.all([
        Promise.all(
            CATALOG_VERTICALS.map((vertical) => readVertical({ vertical, readers: input.readers }))
        ),
        readAddons({ catalogModel: input.catalogModel ?? integrationCatalogModel })
    ]);
    const catalog = IntegrationCatalogSchema.parse({
        generatedAt: input.now.toISOString(),
        verticals,
        addons: addonRows
    });
    return { catalog, etag: integrationCatalogEtag({ catalog }) };
}
