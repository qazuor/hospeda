import type { WhatsappQuotaConsumptionModel } from '@repo/db';
import { isUnlimitedLimit, type VerticalEnum } from '@repo/schemas';
import { type BootstrapCoverageReader, type EffectiveSetPort, isGranted } from '@repo/verticals';
import {
    AI_ENTITLEMENT_KEY_BY_FEATURE,
    AI_LIMIT_KEY_BY_FEATURE
} from '../../utils/listing-access/ai-quota-catalog';
import { apiLogger } from '../../utils/logger';
import {
    assembleWhatsAppQuota,
    planWhatsAppQuotaTerms,
    WHATSAPP_VERTICALS,
    type WhatsAppExpiredTrial,
    type WhatsAppQuotaPeriod,
    type WhatsAppQuotaTerm,
    type WhatsAppQuotaTermSpec,
    type WhatsAppVertical
} from './whatsapp-quota-terms';

export { WHATSAPP_VERTICALS } from './whatsapp-quota-terms';

const ENTITLEMENT_KEY = AI_ENTITLEMENT_KEY_BY_FEATURE.whatsapp_assistant;
const MONTHLY_LIMIT_KEY = AI_LIMIT_KEY_BY_FEATURE.whatsapp_assistant;
/** HOS-2783: the trial-window limit, an override of the trial plan. */
export const WHATSAPP_TRIAL_LIMIT_KEY = 'max_whatsapp_interactions_per_trial';

/** The attribution counts the resolver reads (`WhatsappQuotaConsumptionModel`). */
export type WhatsAppQuotaConsumptionPort = Pick<
    WhatsappQuotaConsumptionModel,
    'countTrialAttributed' | 'countMonthlyAttributed'
>;

/** Ports the resolver reads through; injected so tests use fakes. */
export interface WhatsAppQuotaDeps {
    /** Effective-set reader (plan + add-on + grants already folded in). */
    readonly effectiveSet: EffectiveSetPort;
    /** The trial row of a vertical: status, plan and window (HOS-2783). */
    readonly trials: Pick<BootstrapCoverageReader, 'findTrial'>;
    /** Interactions attributed per term (HOS-2783 spec 6.6). */
    readonly consumption: WhatsAppQuotaConsumptionPort;
    /** Where a trial key without a live trial is reported; defaults to the API logger. */
    readonly logger?: Pick<typeof apiLogger, 'warn' | 'debug'>;
}

/** Input of {@link resolveWhatsAppQuota}. */
export interface ResolveWhatsAppQuotaInput {
    /** The person whose WhatsApp quota is resolved. */
    readonly userId: string;
    /** Reference instant: selects the month and decides whether a trial is live. */
    readonly now: Date;
    /** Injected ports. */
    readonly deps: WhatsAppQuotaDeps;
}

/** The person's cross-vertical WhatsApp quota. */
export interface WhatsAppQuota {
    /** Whether at least one vertical grants `whatsapp_assistant_access`. */
    readonly hasAccess: boolean;
    /** Sum of the term limits, or `'unlimited'`. `0` without access. */
    readonly limit: number | 'unlimited';
    /** Interactions counted across the terms (sum of `used`). `0` without access. */
    readonly count: number;
    /** Sum of the term balances, or `'unlimited'`. `0` without access: cut off. */
    readonly remaining: number | 'unlimited';
    /** Verticals where the entitlement is granted. */
    readonly verticalsWithAccess: readonly VerticalEnum[];
    /**
     * Verticals with access that contribute to the monthly term (a positive or
     * unlimited monthly limit), in {@link WHATSAPP_VERTICALS} order. A vertical
     * with access but no monthly contribution (a courtesy or grant) is not here.
     */
    readonly monthlyVerticals: readonly WhatsAppVertical[];
    /** Counted terms in consumption order (trials by `endsAt`, then monthly). */
    readonly terms: readonly WhatsAppQuotaTerm[];
    /** Notice period; `null` without access or when unlimited. */
    readonly period: WhatsAppQuotaPeriod | null;
    /** `trial.trialPlanId` of each vertical with a trial term (the panel names it). */
    readonly trialPlanIdByVertical: Readonly<Partial<Record<WhatsAppVertical, string>>>;
    /** Trials past `endsAt` the expiry cron has not closed yet (AC-13), by `endsAt`. */
    readonly expiredTrials: readonly WhatsAppExpiredTrial[];
}

/** Bound on the remembered skipped-trial warnings; the set is cleared past it. */
const SKIPPED_TRIAL_WARNINGS_MAX = 10_000;
/** `(user, vertical, trial start)` triples already warned in this process. */
const warnedSkippedTrials = new Set<string>();

/**
 * Logs a trial key without a live trial at `warn` once per `(user, vertical,
 * trial)` per process and at `debug` after that: the gap before the expiry cron
 * repeats on every message the person sends.
 */
function reportSkippedTrial(input: {
    readonly logger: Pick<typeof apiLogger, 'warn' | 'debug'>;
    readonly userId: string;
    readonly vertical: WhatsAppVertical;
    readonly startedAt: Date | null | undefined;
}): void {
    const { logger, userId, vertical } = input;
    const identity = `${userId}|${vertical}|${input.startedAt?.toISOString() ?? 'none'}`;
    const message =
        'whatsapp-quota: trial limit key present without a live trial window; no trial term';
    if (warnedSkippedTrials.has(identity)) {
        logger.debug({ userId, vertical }, message);
        return;
    }
    if (warnedSkippedTrials.size >= SKIPPED_TRIAL_WARNINGS_MAX) warnedSkippedTrials.clear();
    warnedSkippedTrials.add(identity);
    logger.warn({ userId, vertical }, message);
}

const NO_ACCESS: WhatsAppQuota = {
    hasAccess: false,
    limit: 0,
    count: 0,
    remaining: 0,
    verticalsWithAccess: [],
    monthlyVerticals: [],
    terms: [],
    period: null,
    trialPlanIdByVertical: {},
    expiredTrials: []
};

/** Transaction handle the consumption port accepts. */
type ConsumptionTx = Parameters<WhatsAppQuotaConsumptionPort['countMonthlyAttributed']>[0]['tx'];

/**
 * Counts the interactions attributed to one term inside its window.
 *
 * @param input - The term spec, the user and the consumption port.
 * @returns The term's `used`.
 */
export function countTermUsage(input: {
    readonly spec: WhatsAppQuotaTermSpec;
    readonly userId: string;
    readonly consumption: WhatsAppQuotaConsumptionPort;
    /** The current interaction's `ai_usage` row, excluded from a monthly recount. */
    readonly excludeAiUsageId?: string;
    readonly tx?: ConsumptionTx;
}): Promise<number> {
    const { spec, userId, consumption, tx } = input;
    if (spec.kind === 'trial' && spec.vertical !== null) {
        return consumption.countTrialAttributed({
            userId,
            vertical: spec.vertical,
            from: spec.window.from,
            to: spec.window.to,
            ...(tx ? { tx } : {})
        });
    }
    return consumption.countMonthlyAttributed({
        userId,
        from: spec.window.from,
        to: spec.window.to,
        ...(input.excludeAiUsageId ? { excludeAiUsageId: input.excludeAiUsageId } : {}),
        ...(tx ? { tx } : {})
    });
}

/**
 * Resolves the WhatsApp assistant quota of one person across verticals.
 *
 * Owner decisions (HOS-2185 spec 6.7, HOS-2783 spec 6.1): access is any vertical
 * granting `whatsapp_assistant_access`; the MONTHLY term is the sum of the
 * per-vertical `max_whatsapp_interactions_per_month` of those verticals; each
 * vertical with a live trial and the trial key adds a TRIAL term over
 * `[startedAt, endsAt)`. Each term counts only the interactions attributed to it
 * (`whatsapp_quota_consumption`; the monthly term counts `ai_usage` minus the
 * trial attributions). Any unlimited term makes the whole quota unlimited.
 *
 * @param input - See {@link ResolveWhatsAppQuotaInput}
 * @returns The resolved quota
 */
export async function resolveWhatsAppQuota(
    input: ResolveWhatsAppQuotaInput
): Promise<WhatsAppQuota> {
    const { userId, now, deps } = input;

    const perVertical = await Promise.all(
        WHATSAPP_VERTICALS.map(async (vertical) => {
            const effective = await deps.effectiveSet({ userId, vertical });
            const hasAccess = isGranted({ effective, key: ENTITLEMENT_KEY, userId, vertical });
            const monthlyLimit =
                effective.limits.get({ key: MONTHLY_LIMIT_KEY, userId, vertical }) ?? 0;
            const trialLimit =
                effective.limits.get({ key: WHATSAPP_TRIAL_LIMIT_KEY, userId, vertical }) ??
                undefined;
            const trial =
                hasAccess && trialLimit !== undefined
                    ? await deps.trials.findTrial({ userId, vertical })
                    : null;
            return { vertical, hasAccess, monthlyLimit, trialLimit, trial };
        })
    );

    const plan = planWhatsAppQuotaTerms({ now, verticals: perVertical });
    if (!plan.hasAccess) return NO_ACCESS;

    const logger = deps.logger ?? apiLogger;
    for (const vertical of plan.skippedTrials) {
        const startedAt = perVertical.find((entry) => entry.vertical === vertical)?.trial
            ?.startedAt;
        reportSkippedTrial({ logger, userId, vertical, startedAt });
    }

    const usedById = new Map(
        await Promise.all(
            plan.specs.map(
                async (spec) =>
                    [
                        spec.id,
                        await countTermUsage({ spec, userId, consumption: deps.consumption })
                    ] as const
            )
        )
    );
    const balance = assembleWhatsAppQuota({
        specs: plan.specs,
        usedById: (spec) => usedById.get(spec.id) ?? 0
    });

    const trialPlanIdByVertical: Partial<Record<WhatsAppVertical, string>> = {};
    for (const entry of perVertical) {
        const hasTerm = balance.terms.some((term) => term.vertical === entry.vertical);
        if (hasTerm && entry.trial?.trialPlanId) {
            trialPlanIdByVertical[entry.vertical] = entry.trial.trialPlanId;
        }
    }

    return {
        hasAccess: true,
        limit: balance.limitTotal,
        count: balance.usedTotal,
        remaining: balance.remainingTotal,
        verticalsWithAccess: perVertical
            .filter((entry) => entry.hasAccess)
            .map((entry) => entry.vertical),
        monthlyVerticals: perVertical
            .filter(
                (entry) =>
                    entry.hasAccess &&
                    (isUnlimitedLimit({ value: entry.monthlyLimit }) || entry.monthlyLimit > 0)
            )
            .map((entry) => entry.vertical),
        terms: balance.terms,
        period: balance.period,
        trialPlanIdByVertical,
        expiredTrials: plan.expiredTrials
    };
}
