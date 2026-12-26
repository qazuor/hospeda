/**
 * The pre-trial DRAFT allowance (HOS-1721, DEC-TRIAL-007).
 *
 * A pre-trial owner (no trial row, no live title) folds only the floor and the
 * pre-trial plan, neither of which carries a commercial limit, so every limit
 * read from their effective set is absent and step 7 reads it as `0`. That is
 * the right answer for every limit except the photos: the trial starts at the
 * first publish, the first publish requires a main photo, and so a `0` photo
 * cap on the DRAFT blocks the whole new-host funnel.
 *
 * For the keys in {@link PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL}, and only on a DRAFT, the
 * cap is the value the trial WILL grant once it starts: the same derivation
 * `evaluateTrialStart` stores as the trial's floor (limits from the
 * lowest-rank sellable current version, overridden by the trial plan's current
 * version), resolved through {@link resolveTrialValues}. Every other limit key
 * keeps the `?? 0` reading of step 7.
 *
 * The invariant is "a pre-trial draft holds no more photos than the trial the
 * catalog offers TODAY would grant", not "no more than its first publish
 * allows". Only the catalog guards of `evaluateTrialStart` (trial plan, days
 * > 0, a sellable version) are replicated; its per-account guards are not. An
 * account whose email pseudonym already consumed a trial
 * (`EMAIL_PSEUDONYM_ALREADY_USED`) still gets this allowance on its drafts,
 * yet its first publish starts no trial and goes to the subscription path, so
 * the draft may then hold more photos than the plan it subscribes to. A later
 * catalog change to the lowest-rank plan's photo limit has the same effect.
 * Neither case is pruned at publish.
 */
import type { BillingForVerticals, CoverageResponse } from '@repo/billing-verticals-contract';
import { LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL, LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import type { BootstrapCoverageReader } from '../coverage/trial-and-base-sources';
import { resolveEffectiveSet } from '../effective-set/resolve-effective-set';
import { resolveTrialValues } from '../effective-set/trial-ratchet';
import type { SourceGrant } from '../effective-set/types';
import {
    type RehydratedEffectiveSet,
    rehydrateEffectiveSet
} from '../effective-set-cache/snapshot';
import type { PlanCatalogReader } from '../plan-catalog/catalog-reader';
import type { TrialStartReader } from '../trial/trial-start-types';

/**
 * Photo keys a pre-trial owner may use on a DRAFT at the trial's cap: the listing gallery and,
 * in accommodation, the photos of each unit (HOS-55).
 */
export const PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL: Readonly<
    Partial<Record<VerticalEnum, readonly string[]>>
> = {
    [VerticalEnum.ACCOMMODATION]: [
        LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.accommodation,
        LimitKeyEnum.MAX_PHOTOS_PER_UNIT
    ],
    [VerticalEnum.VENUE]: [LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.venue],
    [VerticalEnum.EXPERIENCE]: [LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.experience]
};

/**
 * Port that answers the pre-trial DRAFT caps of one account and vertical: an
 * empty map when the account is not pre-trial, or the vertical grants no trial.
 */
export type PreTrialDraftLimitsPort = (args: {
    readonly userId: string;
    readonly vertical: VerticalEnum;
}) => Promise<ReadonlyMap<string, number>>;

/**
 * Whether `key` is a limit a pre-trial owner may use on a DRAFT of `vertical`.
 *
 * @param input.vertical - The listing vertical.
 * @param input.key - The limit key step 7 checks.
 * @returns `true` for a key in {@link PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL}.
 */
export function isPreTrialDraftLimitKey({
    vertical,
    key
}: {
    readonly vertical: VerticalEnum;
    readonly key: string;
}): boolean {
    return PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL[vertical]?.includes(key) ?? false;
}

/**
 * Whether a coverage answer describes a pre-trial account: no live title, and
 * a TRIAL source whose clock has not started (no trial row yet). An account
 * whose trial ran out has no such source and is NOT pre-trial.
 *
 * @param input.coverage - The coverage of one account and vertical.
 * @returns `true` only for the pre-trial state.
 */
export function isPreTrialCoverage({ coverage }: { readonly coverage: CoverageResponse }): boolean {
    return (
        !coverage.covered &&
        coverage.sources.some((source) => source.type === 'TRIAL' && source.since === 'NOT_STARTED')
    );
}

/** What every pre-trial read needs. */
interface PreTrialInput {
    readonly billing: Pick<BillingForVerticals, 'coverage'>;
    readonly reader: PlanCatalogReader;
    readonly trialPlans: Pick<TrialStartReader, 'findTrialPlan'>;
    readonly userId: string;
    readonly vertical: VerticalEnum;
}

/**
 * Everything the trial would grant if it started now, or `null` when the account
 * is not pre-trial, the vertical has no trial, or nothing is sellable.
 */
async function resolvePreTrialGrants(input: PreTrialInput): Promise<readonly SourceGrant[] | null> {
    const coverage = await input.billing.coverage({
        userId: input.userId,
        vertical: input.vertical
    });
    if (!isPreTrialCoverage({ coverage })) return null;
    const trialPlan = await input.trialPlans.findTrialPlan({ vertical: input.vertical });
    if (!trialPlan || trialPlan.trialDays <= 0) return null;
    const versions = await input.reader.findSellableCurrentVersions({ vertical: input.vertical });
    const lowest = versions[0];
    const highest = versions[versions.length - 1];
    if (!lowest || !highest) return null;
    // The floor `evaluateTrialStart` would store if the trial started now.
    return resolveTrialValues({
        reader: input.reader,
        trial: {
            userId: input.userId,
            vertical: input.vertical,
            trialPlanId: trialPlan.planId,
            floor: {
                entitlementsVersionId: highest.id,
                limitsVersionId: lowest.id,
                trialPlanVersionId: trialPlan.planVersionId
            }
        }
    });
}

/**
 * The effective set a pre-trial account WILL hold once its first publish starts the
 * trial. Only the preview of a DRAFT reads it (HOS-354), to show the listing as it
 * will be published. It authorizes nothing: never use it to allow an operation.
 *
 * @param input - Same readers as {@link resolvePreTrialDraftLimits}, plus the trials
 *   the current set resolves with.
 * @returns The set, or `null` when the account is not pre-trial or gets no trial.
 */
export async function resolvePreTrialEffectiveSet(
    input: PreTrialInput & { readonly trials: Pick<BootstrapCoverageReader, 'findTrial'> }
): Promise<RehydratedEffectiveSet | null> {
    const grants = await resolvePreTrialGrants(input);
    if (!grants) return null;
    const current = await resolveEffectiveSet(input);
    const granted = new Set(grants.map(({ key }) => key));
    return rehydrateEffectiveSet({
        version: 1,
        ...current,
        entries: [...current.entries.filter(({ key }) => !granted.has(key)), ...grants]
    });
}

/**
 * Resolves the pre-trial DRAFT caps of one account and vertical.
 *
 * @param input.billing - Billing's coverage query.
 * @param input.reader - Reads the plan catalog.
 * @param input.trialPlans - Reads the vertical's trial plan and its current version.
 * @param input.userId - The listing owner.
 * @param input.vertical - The listing vertical.
 * @returns The caps of the vertical's keys in
 * {@link PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL} the trial will grant; empty
 * when the vertical has no such key, the account is not pre-trial, the
 * vertical has no trial plan, its trial grants no days, or nothing is sellable.
 * @throws Whatever {@link resolveTrialValues} throws (e.g.
 * `CatalogVersionNotFoundError` when the trial plan has no current version).
 * Callers decide: step 7 lets it propagate (fail-closed: nothing is allowed),
 * the effective-set read drops the field.
 */
export async function resolvePreTrialDraftLimits(
    input: PreTrialInput
): Promise<ReadonlyMap<string, number>> {
    const limits = new Map<string, number>();
    if (!PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL[input.vertical]) return limits;
    for (const grant of (await resolvePreTrialGrants(input)) ?? [])
        if (isPreTrialDraftLimitKey({ vertical: input.vertical, key: grant.key }))
            limits.set(grant.key, grant.value);
    return limits;
}
