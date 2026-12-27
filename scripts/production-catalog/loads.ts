import type { CatalogLoad } from '../generate-catalog-sql.js';
import { renderInsert } from '../generate-catalog-sql.js';
import { catalogId, type PlanCatalogDefinition, PRODUCTION_PLAN_CATALOG } from './catalog.js';

export const PLAN_CATALOG_LOAD_NAMES = [
    'plan',
    'plan_version',
    'plan_version_entitlement',
    'plan_version_limit'
] as const;

/**
 * Build the four plan-only loads.
 *
 * `plan.family` is a column of the load as soon as one plan declares it, even as
 * `null`. Only the projection of a migration older than the column (HOS-55)
 * declares it nowhere, and then the generated SQL does not name it.
 */
export function buildPlanCatalogLoads(
    catalog: readonly PlanCatalogDefinition[] = PRODUCTION_PLAN_CATALOG
): readonly [CatalogLoad, CatalogLoad, CatalogLoad, CatalogLoad] {
    const hasFamily = catalog.some((plan) => plan.family !== undefined);
    return [
        {
            table: 'plan',
            label: 'production catalog plan',
            columns: [
                'id',
                'vertical',
                'slug',
                'name',
                'pricing_order',
                'role',
                ...(hasFamily ? ['family'] : [])
            ],
            cosmeticColumns: ['name'],
            rows: catalog.map((plan) => [
                catalogId(`plan:${plan.vertical}:${plan.slug}`),
                plan.vertical,
                plan.slug,
                plan.name,
                plan.pricingOrder,
                plan.role,
                ...(hasFamily ? [plan.family ?? null] : [])
            ])
        },
        {
            table: 'plan_version',
            label: 'production catalog plan_version',
            columns: [
                'id',
                'plan_id',
                'vertical',
                'rank',
                'sellable',
                'current',
                'grace_days',
                'trial_days',
                'allows_pause',
                'inherits_tourist_vip'
            ],
            rows: catalog.map((plan) => {
                const key = `plan:${plan.vertical}:${plan.slug}`;
                const version = plan.version;
                return [
                    catalogId(`${key}:version:1`),
                    catalogId(key),
                    plan.vertical,
                    version.rank,
                    version.sellable,
                    version.current,
                    version.graceDays,
                    version.trialDays,
                    version.allowsPause,
                    version.inheritsTouristVip
                ];
            })
        },
        {
            table: 'plan_version_entitlement',
            label: 'production catalog plan_version_entitlement',
            columns: ['id', 'plan_version_id', 'key', 'plan_quota', 'trial_quota'],
            rows: catalog.flatMap((plan) => {
                const versionKey = `plan:${plan.vertical}:${plan.slug}:version:1`;
                return plan.version.entitlements.map((entry) => [
                    catalogId(`${versionKey}:entitlement:${entry.key}`),
                    catalogId(versionKey),
                    entry.key,
                    entry.planQuota ?? null,
                    entry.trialQuota ?? null
                ]);
            })
        },
        {
            table: 'plan_version_limit',
            label: 'production catalog plan_version_limit',
            columns: ['id', 'plan_version_id', 'key', 'value'],
            rows: catalog.flatMap((plan) => {
                const versionKey = `plan:${plan.vertical}:${plan.slug}:version:1`;
                return plan.version.limits.map((entry) => [
                    catalogId(`${versionKey}:limit:${entry.key}`),
                    catalogId(versionKey),
                    entry.key,
                    entry.value
                ]);
            })
        }
    ];
}

/** SQL committed in the V2.4b structural migration. */
export function generatePlanCatalogSql(
    catalog: readonly PlanCatalogDefinition[] = PRODUCTION_PLAN_CATALOG
): string {
    return `${buildPlanCatalogLoads(catalog)
        .filter((load) => load.rows.length > 0)
        .map((load) => renderInsert({ load }))
        .join('\n--> statement-breakpoint\n')}\n`;
}
