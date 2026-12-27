/** Shared rows and helpers of the launches that reach private plans (HOS-3494). */
import { type DrizzleClient, sql } from '@repo/db';
import {
    createPrivatePlan,
    publishPrivatePlanVersion
} from '../../../../src/services/plan-catalog/private-plan.service.js';
import {
    type PublicPlanLaunchChange,
    propagateAdditionsToPrivatePlans
} from '../../../../src/services/plan-catalog/propagate-additions-to-private-plans.js';
import { getServiceTestDb } from '../helpers.js';
import {
    agreementActor,
    createInput,
    readStoredVersion,
    seedBasePlan
} from './private-plan-writer-fixtures.js';

const actor = agreementActor();
export const now = new Date('2026-12-26T12:00:00Z');
export const NEW_FEATURE = 'venue_event_stats';
export const PHOTOS = 'max_photos_per_venue';

type Launch = Partial<Omit<PublicPlanLaunchChange, 'originPlanId'>>;

export const change = (originPlanId: string, launch: Launch): PublicPlanLaunchChange => ({
    originPlanId,
    entitlements: [],
    limits: [],
    ...launch
});

export const feature = (key = NEW_FEATURE) => ({ entitlements: [{ key, planQuota: null }] });

/** Runs one launch in a transaction of its own and commits it. */
export const launch = (changes: readonly PublicPlanLaunchChange[], launchKey = 'test-launch') =>
    getServiceTestDb().transaction((tx) =>
        propagateAdditionsToPrivatePlans({ tx, launchKey, now, changes })
    );

export const signalOf = async (tx: DrizzleClient) => {
    const { rows } = await tx.execute(
        sql`SELECT coalesce(current_setting('hospeda.catalog_additive_grant', true), '') AS signal`
    );
    return (rows[0] as { signal: string }).signal;
};

/** A private plan with an OLD version and a current one, over a public base. */
export async function seedPlan(
    input: { readonly complements?: { addonVersionId: string; quantity: number }[] } = {}
) {
    const base = await seedBasePlan();
    const body = { ...createInput(base.versionId), complements: input.complements ?? [] };
    const created = await createPrivatePlan({ actor, input: body });
    const { planVersionId } = await publishPrivatePlanVersion({
        actor,
        planId: created.planId,
        input: {
            entitlements: body.entitlements,
            limits: body.limits,
            inheritsTouristVip: false,
            complements: body.complements
        }
    });
    return {
        base,
        body,
        planId: created.planId,
        oldVersionId: created.planVersionId,
        currentVersionId: planVersionId
    };
}

export const publishBody = (body: ReturnType<typeof createInput>) => ({
    entitlements: body.entitlements,
    limits: body.limits,
    inheritsTouristVip: false,
    complements: body.complements
});
export const keysOf = async (versionId: string) =>
    (await readStoredVersion(versionId)).entitlements.map((row) => row.key);
export const limitOf = async (versionId: string, key = PHOTOS) =>
    (await readStoredVersion(versionId)).limits.find((row) => row.key === key)?.value;
