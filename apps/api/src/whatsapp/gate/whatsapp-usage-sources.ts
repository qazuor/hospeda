/**
 * The per-term breakdown of the WhatsApp usage panel (HOS-2783 spec 6.8): each
 * quota term with the plans, add-ons or grants its limit comes from, named as
 * the catalog stores them.
 *
 * The numbers come from the quota the gate enforces ({@link WhatsAppQuota});
 * this module only adds names and serialises dates, so the panel can never
 * disagree with the gate.
 *
 * @module whatsapp/gate/whatsapp-usage-sources
 */
import { planCatalogModel } from '@repo/db';
import {
    isUnlimitedLimit,
    type VerticalEnum,
    type WhatsAppQuotaSource,
    type WhatsAppQuotaTerm as WhatsAppQuotaTermDto,
    type WhatsAppUsagePeriod
} from '@repo/schemas';
import type { LimitSource } from '@repo/verticals';
import { AI_LIMIT_KEY_BY_FEATURE } from '../../utils/listing-access/ai-quota-catalog';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import type { WhatsAppQuota } from './whatsapp-quota-resolver';
import type { WhatsAppQuotaTerm } from './whatsapp-quota-terms';

const MONTHLY_LIMIT_KEY = AI_LIMIT_KEY_BY_FEATURE.whatsapp_assistant;

/** Ports the breakdown reads through; injected so tests use fakes. */
export interface WhatsAppUsageSourceDeps {
    /** The folded sources behind one limit key of one vertical. */
    readonly limitSources: (input: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        readonly key: string;
    }) => Promise<readonly LimitSource[]>;
    /** `planId → plan.name`. */
    readonly planNamesByPlanIds: (input: {
        readonly planIds: readonly string[];
    }) => Promise<ReadonlyMap<string, string>>;
    /** `planVersionId → plan.name`. */
    readonly planNamesByVersionIds: (input: {
        readonly versionIds: readonly string[];
    }) => Promise<ReadonlyMap<string, string>>;
    /** `addonVersionId → addon.name`. */
    readonly addonNamesByVersionIds: (input: {
        readonly versionIds: readonly string[];
    }) => Promise<ReadonlyMap<string, string>>;
}

/**
 * Production ports: the listing-access `limitSources` (same coverage and fold
 * as the gate) and the catalog name lookups.
 *
 * @returns The real ports.
 */
export function createDefaultWhatsAppUsageSourceDeps(): WhatsAppUsageSourceDeps {
    return {
        limitSources: (input) => getListingAccessPorts().limitSources(input),
        planNamesByPlanIds: (input) => planCatalogModel.findPlanNamesByPlanIds(input),
        planNamesByVersionIds: (input) => planCatalogModel.findPlanNamesByVersionIds(input),
        addonNamesByVersionIds: (input) => planCatalogModel.findAddonNamesByVersionIds(input)
    };
}

/** Coverage type → the panel's source kind. A BASE source is a plan version. */
const SOURCE_KIND_BY_TYPE: Readonly<
    Record<LimitSource['type'], WhatsAppQuotaSource['sourceKind']>
> = {
    SUBSCRIPTION: 'PLAN',
    BASE: 'PLAN',
    TRIAL: 'TRIAL',
    ADDON: 'ADDON',
    COURTESY: 'COURTESY',
    GRANT: 'PERMANENT_GRANT'
};

const toLimit = (value: number): number | 'unlimited' =>
    isUnlimitedLimit({ value }) ? 'unlimited' : value;

/** Whether a term is shown: terms with a limit of 0 never appear (spec 6.8). */
const isShown = (term: WhatsAppQuotaTerm): boolean => term.limit === 'unlimited' || term.limit > 0;

/** Output of {@link buildWhatsAppUsageBreakdown}. */
export interface WhatsAppUsageBreakdown {
    readonly remaining: number | 'unlimited';
    readonly period: WhatsAppUsagePeriod | null;
    readonly terms: readonly WhatsAppQuotaTermDto[];
}

/**
 * Builds the panel's breakdown from the resolved quota.
 *
 * @param input - The user, the resolved quota and the ports.
 * @returns `remaining`, `period` and the shown terms with their named sources.
 */
export async function buildWhatsAppUsageBreakdown(input: {
    readonly userId: string;
    readonly quota: WhatsAppQuota;
    readonly deps: WhatsAppUsageSourceDeps;
}): Promise<WhatsAppUsageBreakdown> {
    const { userId, quota, deps } = input;
    const period: WhatsAppUsagePeriod | null = quota.period
        ? { kind: quota.period.kind, endsAt: quota.period.to.toISOString() }
        : null;
    const shown = quota.terms.filter(isShown);
    if (shown.length === 0) return { remaining: quota.remaining, period, terms: [] };

    const monthlyShown = shown.some((term) => term.kind === 'monthly');
    const monthlyByVertical = monthlyShown
        ? await Promise.all(
              quota.verticalsWithAccess.map(async (vertical) => ({
                  vertical,
                  sources: await deps.limitSources({ userId, vertical, key: MONTHLY_LIMIT_KEY })
              }))
          )
        : [];
    const references = monthlyByVertical.flatMap((entry) =>
        entry.sources.map((source) => source.reference)
    );
    const trialPlanIds = Object.values(quota.trialPlanIdByVertical).filter(
        (id): id is string => typeof id === 'string'
    );
    const [trialNames, planNames, addonNames] = await Promise.all([
        deps.planNamesByPlanIds({ planIds: trialPlanIds }),
        deps.planNamesByVersionIds({
            versionIds: references.flatMap((ref) =>
                ref.kind === 'PLAN_VERSION' ? [ref.planVersionId] : []
            )
        }),
        deps.addonNamesByVersionIds({
            versionIds: references.flatMap((ref) =>
                ref.kind === 'ADDON_VERSION' ? [ref.addonVersionId] : []
            )
        })
    ]);

    const monthlySources: WhatsAppQuotaSource[] = monthlyByVertical.flatMap(
        ({ vertical, sources }) =>
            sources.map((source) => ({
                sourceKind: SOURCE_KIND_BY_TYPE[source.type],
                vertical,
                name:
                    (source.reference.kind === 'PLAN_VERSION'
                        ? planNames.get(source.reference.planVersionId)
                        : addonNames.get(source.reference.addonVersionId)) ?? null,
                limit: toLimit(source.value)
            }))
    );

    const terms = shown.map((term): WhatsAppQuotaTermDto => {
        const sources: WhatsAppQuotaSource[] =
            term.kind === 'trial' && term.vertical
                ? [
                      {
                          sourceKind: 'TRIAL',
                          vertical: term.vertical,
                          name:
                              trialNames.get(quota.trialPlanIdByVertical[term.vertical] ?? '') ??
                              null,
                          limit: term.limit
                      }
                  ]
                : monthlySources;
        return {
            id: term.id,
            kind: term.kind,
            limit: term.limit,
            used: term.used,
            remaining: term.remaining,
            windowEndsAt: term.window.to.toISOString(),
            sources
        };
    });
    return { remaining: quota.remaining, period, terms };
}
