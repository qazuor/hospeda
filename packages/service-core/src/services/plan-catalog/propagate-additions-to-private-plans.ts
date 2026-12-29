/**
 * The one function that carries what a launch adds to PUBLIC plans to the private plans based on
 * them (HOS-2211, D45, US-17). In place: no child, line, agreement version or provider link moves.
 */
import {
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    privatePlanComplements,
    sql
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { deriveOwnValues } from '@repo/verticals';
import { ServiceError } from '../../types';
import { enqueueAgreementAdditionsNotices } from './agreement-additions-notice.js';
import {
    type PrivatePlanAddition,
    type PrivatePlanAdditions,
    type PublicPlanChange,
    resolvePrivatePlanAdditions
} from './private-plan-additions.js';
import { readAgreementsUsingPlans } from './private-plan-affected-agreements.reads.js';
import {
    readComplementCandidates,
    requireComplementCandidate
} from './private-plan-complements.js';
import { readVersionValues } from './private-plan-version-values.reads.js';

/** What a launch adds to, or raises in, one public plan. */
export interface PublicPlanLaunchChange extends PublicPlanChange {
    /** The PUBLIC plan the private ones name as their origin. */
    readonly originPlanId: string;
}

/** Input of {@link propagateAdditionsToPrivatePlans}. */
export interface PropagateAdditionsInput {
    /** The launch's own transaction: it commits or fails as a whole. */
    readonly tx: DrizzleClient;
    /** The data-migration name, or `plan-version:<id>` from the admin. */
    readonly launchKey: string;
    /** The launch's instant, for the customer notice of the launch. */
    readonly now: Date;
    readonly changes: readonly PublicPlanLaunchChange[];
}

/** What the launch reached. */
export interface PropagateAdditionsResult {
    /** Private plans where at least one version gained something, in id order. */
    readonly affectedPlanIds: readonly string[];
    /** Agreements in force with a line on any version of those plans, in id order. */
    readonly affectedAgreementIds: readonly string[];
}

interface VersionAdditions {
    readonly planVersionId: string;
    readonly additions: PrivatePlanAdditions;
}

/**
 * Locks the public plans of the launch and then the private ones based on them, `FOR UPDATE`,
 * each group in id order. Publishing a private version takes the same lock, and creating a
 * private plan takes its origin `FOR SHARE`, so neither is missed and none of them deadlocks.
 *
 * @throws ServiceError when a change does not name a PUBLIC plan: skipping it would lose a launch
 */
async function lockPlans({
    tx,
    originPlanIds
}: {
    readonly tx: DrizzleClient;
    readonly originPlanIds: readonly string[];
}) {
    const origins = await tx
        .select({ id: plans.id })
        .from(plans)
        .where(and(inArray(plans.id, [...originPlanIds]), eq(plans.visibility, 'PUBLIC')))
        .orderBy(asc(plans.id))
        .for('update');
    if (origins.length !== originPlanIds.length) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'A launch names a plan that is not a public one'
        );
    }
    return tx
        .select({ id: plans.id, originPlanId: plans.originPlanId })
        .from(plans)
        .where(
            and(eq(plans.visibility, 'PRIVATE'), inArray(plans.originPlanId, [...originPlanIds]))
        )
        .orderBy(asc(plans.id))
        .for('update');
}

/** Resolves, without writing, what every version of the given plans gains. */
async function resolveVersions({
    tx,
    privatePlans,
    changeOf
}: {
    readonly tx: DrizzleClient;
    readonly privatePlans: readonly {
        readonly id: string;
        readonly originPlanId: string | null;
    }[];
    readonly changeOf: (originPlanId: string) => PublicPlanChange;
}) {
    // A launch reads this AFTER its locks: a version published while it waited is here too.
    const versions = await tx
        .select({ id: planVersions.id, planId: planVersions.planId })
        .from(planVersions)
        .where(
            inArray(
                planVersions.planId,
                privatePlans.map((plan) => plan.id)
            )
        )
        .orderBy(asc(planVersions.planId), asc(planVersions.id));
    const versionIds = versions.map((version) => version.id);
    const valuesOf = await readVersionValues({ db: tx, versionIds });
    const complements = await tx
        .select()
        .from(privatePlanComplements)
        .where(inArray(privatePlanComplements.planVersionId, versionIds));
    const candidates = await readComplementCandidates({
        tx,
        addonVersionIds: [...new Set(complements.map((row) => row.addonVersionId))]
    });
    const originOf = new Map(privatePlans.map((plan) => [plan.id, plan.originPlanId as string]));
    return versions.map((version) => {
        const stored = valuesOf(version.id);
        const own = complements
            .filter((row) => row.planVersionId === version.id)
            .map(({ addonVersionId, quantity }) => {
                const { entitlements, limits } = requireComplementCandidate({
                    candidates,
                    addonVersionId
                });
                return { addonVersionId, quantity, entitlements, limits };
            });
        const { ownEntitlements, ownLimits } = deriveOwnValues({ ...stored, complements: own });
        return {
            planId: version.planId,
            planVersionId: version.id,
            additions: resolvePrivatePlanAdditions({
                own: { entitlements: ownEntitlements, limits: ownLimits },
                complements: own,
                change: changeOf(originOf.get(version.planId) as string)
            })
        };
    });
}

/**
 * Writes the differences under the additive-grant signal of extras 041. A savepoint of its own:
 * if a write is refused, the signal is undone with it, whatever the caller does with the error.
 */
async function writeAdditions({
    tx,
    launchKey,
    versions
}: {
    readonly tx: DrizzleClient;
    readonly launchKey: string;
    readonly versions: readonly VersionAdditions[];
}): Promise<void> {
    await tx.transaction(async (savepoint) => {
        const signal = (value: string) =>
            savepoint.execute(
                sql`SELECT set_config('hospeda.catalog_additive_grant', ${value}, true)`
            );
        await signal(`private-plans:${launchKey}`);
        for (const { planVersionId, additions } of versions) {
            const { inserts, raises } = additions;
            if (inserts.entitlements.length > 0) {
                await savepoint
                    .insert(planVersionEntitlements)
                    .values(inserts.entitlements.map((row) => ({ ...row, planVersionId })));
            }
            if (inserts.limits.length > 0) {
                await savepoint
                    .insert(planVersionLimits)
                    .values(inserts.limits.map((row) => ({ ...row, planVersionId })));
            }
            for (const { key, planQuota } of raises.entitlements) {
                await savepoint
                    .update(planVersionEntitlements)
                    // Unlimited drops both quotas in one statement (extras 041).
                    .set(planQuota === null ? { planQuota, trialQuota: null } : { planQuota })
                    .where(
                        and(
                            eq(planVersionEntitlements.planVersionId, planVersionId),
                            eq(planVersionEntitlements.key, key)
                        )
                    );
            }
            for (const { key, value } of raises.limits) {
                await savepoint
                    .update(planVersionLimits)
                    .set({ value })
                    .where(
                        and(
                            eq(planVersionLimits.planVersionId, planVersionId),
                            eq(planVersionLimits.key, key)
                        )
                    );
            }
        }
        await signal('');
    });
}

/**
 * Applies a public launch to EVERY version of the private plans based on the plans it changes,
 * current or not: each child, offer and reused plan points at its own version. It only adds or
 * raises, as `resolvePrivatePlanAdditions` decides, and running it twice changes nothing.
 *
 * Trap: it leaves `hospeda.catalog_additive_grant` EMPTY. A data-migration that set its own
 * signal before calling this and still has rows to insert must set it again.
 *
 * @param input.tx - The launch's transaction, `READ COMMITTED`
 * @param input.launchKey - What names the launch in the signal and in its customer notice
 * @param input.changes - What each public plan gains; several entries may name the same plan
 * @returns The private plans that gained something and the agreements in force that use them
 * @throws ServiceError when a change names a plan that is not public, or a finite sum of the
 *   complements would reach "unlimited"; nothing is written
 */
export async function propagateAdditionsToPrivatePlans(
    input: PropagateAdditionsInput
): Promise<PropagateAdditionsResult> {
    const { tx, launchKey, changes } = input;
    const originPlanIds = [...new Set(changes.map((change) => change.originPlanId))];
    const privatePlans = await lockPlans({ tx, originPlanIds });
    const versions = await resolveVersions({
        tx,
        privatePlans,
        changeOf: (originPlanId) => {
            const own = changes.filter((change) => change.originPlanId === originPlanId);
            return {
                entitlements: own.flatMap((change) => change.entitlements),
                limits: own.flatMap((change) => change.limits)
            };
        }
    });
    const gained = versions.filter(({ additions }) => additions.additions.length > 0);
    await writeAdditions({ tx, launchKey, versions: gained });
    // The customer notice is enqueued in the same transaction: a launch that commits mails, one
    // that rolls back mails nothing (AC-17.9, AC-17.11).
    await enqueueAgreementAdditionsNotices({
        tx,
        launchKey,
        now: input.now,
        gained: gained.map(({ planVersionId, additions }) => ({
            planVersionId,
            additions: additions.additions
        }))
    });
    const affectedPlanIds = [...new Set(gained.map((version) => version.planId))];
    return {
        affectedPlanIds,
        affectedAgreementIds: await readAgreementsUsingPlans({ tx, planIds: affectedPlanIds })
    };
}

/** What a launch would reach, for the confirmation shown before it. */
export interface PrivatePlansLaunchPreview {
    /** Private plans where at least one version would gain something, in id order. */
    readonly affectedPlans: readonly { readonly planId: string; readonly name: string }[];
    /** Every key at least one of them would gain, with the value the public plan gives it. */
    readonly additions: readonly PrivatePlanAddition[];
    /** Agreements in force that use those plans. */
    readonly agreementsToNotify: number;
}

/**
 * What {@link propagateAdditionsToPrivatePlans} would do for one public plan, read without locks
 * and without writing. The launch resolves it again under its own locks.
 *
 * @param input.db - Any client; nothing is written through it
 * @param input.change - What the launch adds to or raises in the public plan
 */
export async function previewAdditionsToPrivatePlans(input: {
    readonly db: DrizzleClient;
    readonly change: PublicPlanLaunchChange;
}): Promise<PrivatePlansLaunchPreview> {
    const { db, change } = input;
    const privatePlans = await db
        .select({ id: plans.id, name: plans.name, originPlanId: plans.originPlanId })
        .from(plans)
        .where(and(eq(plans.visibility, 'PRIVATE'), eq(plans.originPlanId, change.originPlanId)))
        .orderBy(asc(plans.id));
    const versions = await resolveVersions({ tx: db, privatePlans, changeOf: () => change });
    const gained = versions.filter(({ additions }) => additions.additions.length > 0);
    const planIds = new Set(gained.map(({ planId }) => planId));
    // One row per key: the stored value of each plan also carries its own complements.
    const reached = new Set(
        gained.flatMap(({ additions }) =>
            additions.additions.map(({ kind, key }) => `${kind}:${key}`)
        )
    );
    const launched: readonly PrivatePlanAddition[] = [
        ...change.entitlements.map(({ key, planQuota }) => ({
            kind: 'FEATURE' as const,
            key,
            value: planQuota
        })),
        ...change.limits.map(({ key, value }) => ({ kind: 'LIMIT' as const, key, value }))
    ];
    return {
        affectedPlans: privatePlans
            .filter(({ id }) => planIds.has(id))
            .map(({ id, name }) => ({ planId: id, name })),
        additions: launched.filter(({ kind, key }) => reached.has(`${kind}:${key}`)),
        agreementsToNotify: (await readAgreementsUsingPlans({ tx: db, planIds: [...planIds] }))
            .length
    };
}
