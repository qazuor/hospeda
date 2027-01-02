import {
    getEntitlementKeyCapability,
    getLimitKeyCapability,
    type PrivatePlanListResponse,
    type PrivatePlanOptionsResponse,
    type PublishPrivatePlanVersionRequest,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { foldPrivatePlanComplements } from '@repo/verticals';
import type { PlanVersionDraft } from '@/features/billing-plan-catalog/lib/plan-version-draft';

/** Values of an editor; commercial public-plan fields deliberately do not exist. */
export interface PrivatePlanDraft extends Pick<PlanVersionDraft, 'entitlements' | 'limits'> {
    basePlanVersionId: string;
    inheritsTouristVip: boolean;
    complements: PublishPrivatePlanVersionRequest['complements'];
    retainedKeys: string[];
}

/** Private bases start from own values, never the already-folded options values. */
export function privatePlanDraft({
    base,
    privatePlan
}: {
    base: PrivatePlanOptionsResponse['basePlans'][number];
    privatePlan?: PrivatePlanListResponse['plans'][number];
}): PrivatePlanDraft | null {
    if (
        base.visibility === 'PRIVATE' &&
        privatePlan?.currentVersion.planVersionId !== base.planVersionId
    )
        return null;
    const version = privatePlan?.currentVersion;
    return {
        basePlanVersionId: base.planVersionId,
        inheritsTouristVip: base.inheritsTouristVip,
        entitlements: (version?.ownEntitlements ?? base.entitlements).map((row) => ({
            rowId: row.key,
            key: row.key,
            planQuota: row.planQuota === null ? '' : String(row.planQuota),
            trialQuota: ''
        })),
        limits: (version?.ownLimits ?? base.limits).map((row) => ({
            rowId: row.key,
            key: row.key,
            value: String(row.value)
        })),
        complements:
            version?.complements.map(({ addonVersionId, quantity }) => ({
                addonVersionId,
                quantity
            })) ?? [],
        retainedKeys: version
            ? [
                  ...version.ownEntitlements
                      .filter((row) => row.alsoFromComplement)
                      .map((row) => row.key),
                  ...version.ownLimits
                      .filter(
                          (row) => row.alsoFromComplement || row.value === UNLIMITED_LIMIT_VALUE
                      )
                      .map((row) => row.key)
              ]
            : []
    };
}

/** Closed request: annotations and computed totals never travel to the writer. */
export function privatePlanContent({
    draft
}: {
    draft: PrivatePlanDraft;
}): PublishPrivatePlanVersionRequest {
    return {
        basePlanVersionId: draft.basePlanVersionId,
        inheritsTouristVip: draft.inheritsTouristVip,
        entitlements: draft.entitlements
            .filter((row) => row.key)
            .map(({ key, planQuota }) => ({
                key,
                planQuota: planQuota.trim() ? Number(planQuota) : null
            })),
        limits: draft.limits
            .filter((row) => row.key)
            .map(({ key, value }) => ({ key, value: value.trim() ? Number(value) : Number.NaN })),
        complements: draft.complements
    };
}

/** Shared domain fold for the on-screen result; unavailable historical grants are not guessed. */
export function privatePlanResult({
    draft,
    options
}: {
    draft: PrivatePlanDraft;
    options: PrivatePlanOptionsResponse;
}) {
    const content = privatePlanContent({ draft });
    if (
        draft.complements.some(
            (row) =>
                !options.complements.some((option) => option.addonVersionId === row.addonVersionId)
        )
    )
        return null;
    return foldPrivatePlanComplements({
        entitlements: content.entitlements.map(({ key, planQuota }) => ({
            key,
            planQuota: planQuota ?? null
        })),
        limits: content.limits,
        complements: draft.complements.flatMap((row) => {
            const option = options.complements.find(
                (item) => item.addonVersionId === row.addonVersionId
            );
            return option ? [{ ...row, ...option.grants }] : [];
        })
    });
}

/** Capability checks use the same catalog metadata as the service, including selected grants. */
export function complementHasCapabilities({
    draft,
    options,
    candidate
}: {
    draft: PrivatePlanDraft;
    options: PrivatePlanOptionsResponse;
    candidate: PrivatePlanOptionsResponse['complements'][number];
}) {
    const granted = new Set([
        ...draft.entitlements.map((row) => row.key),
        ...candidate.grants.entitlements,
        ...options.complements
            .filter((item) =>
                draft.complements.some((row) => row.addonVersionId === item.addonVersionId)
            )
            .flatMap((item) => item.grants.entitlements)
    ]);
    return [
        ...candidate.grants.entitlements.map((key) => getEntitlementKeyCapability({ key })),
        ...candidate.grants.limits.map(({ key }) => getLimitKeyCapability({ key }))
    ].every((key) => !key || granted.has(key));
}

/**
 * Whether the plan gained, after the editor was opened, a key that saving would drop: one the
 * version in force has, the opened version did not, and neither the draft nor its complements
 * send. A key staff removed themselves was in the opened version, so it does not count.
 */
export function privatePlanDropsNewKeys({
    draft,
    options,
    opened,
    current
}: {
    draft: PrivatePlanDraft;
    options: PrivatePlanOptionsResponse;
    opened: PrivatePlanListResponse['plans'][number]['currentVersion'];
    current: PrivatePlanListResponse['plans'][number]['currentVersion'];
}): boolean {
    const content = privatePlanContent({ draft });
    const grants = options.complements
        .filter((option) =>
            draft.complements.some((row) => row.addonVersionId === option.addonVersionId)
        )
        .map((option) => option.grants);
    const known = new Set<string>(
        [
            opened,
            content,
            ...grants.map(({ entitlements, limits }) => ({
                entitlements: entitlements.map((key) => ({ key })),
                limits
            }))
        ].flatMap((source) =>
            [...source.entitlements, ...source.limits].map((row) => row.key as string)
        )
    );
    return [...current.entitlements, ...current.limits].some((row) => !known.has(row.key));
}
