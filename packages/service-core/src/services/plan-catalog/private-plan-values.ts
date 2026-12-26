/**
 * Validates and folds the values a private plan version declares (HOS-2211):
 * keys against `catalog_key`, then the complements, folded exactly once.
 */
import { catalogKeys, type DrizzleClient, inArray } from '@repo/db';
import type { Vertical } from '@repo/schemas';
import {
    foldPrivatePlanComplements,
    type PrivatePlanComplementInput,
    type PrivatePlanValuesInput
} from '@repo/verticals';
import { privatePlanRejection } from './private-plan.errors.js';
import { resolveComplements } from './private-plan-complements.js';

/** The values a write request declares, without complements. */
export interface DeclaredPrivatePlanValues {
    readonly entitlements: readonly {
        readonly key: string;
        readonly planQuota?: number | null;
    }[];
    readonly limits: readonly { readonly key: string; readonly value: number }[];
    readonly complements: readonly {
        readonly addonVersionId: string;
        readonly quantity: number;
    }[];
}

/** The rows a private version stores. */
export interface FoldedPrivatePlanValues {
    readonly entitlements: PrivatePlanValuesInput['entitlements'];
    readonly limits: PrivatePlanValuesInput['limits'];
    readonly complements: readonly PrivatePlanComplementInput[];
}

function invalid(message: string) {
    return privatePlanRejection({ reason: 'PRIVATE_PLAN_INVALID_VALUES', message });
}

/**
 * A key must exist in `catalog_key` with the kind of the list naming it (G3);
 * no value or quota is negative; a quota needs a vertical-scoped key; and a key
 * counted over the trial window belongs only to the trial plan.
 */
async function assertDeclaredKeys({
    tx,
    values
}: {
    readonly tx: DrizzleClient;
    readonly values: DeclaredPrivatePlanValues;
}): Promise<void> {
    const keys = [...values.entitlements, ...values.limits].map((item) => item.key);
    const rows =
        keys.length === 0
            ? []
            : await tx.select().from(catalogKeys).where(inArray(catalogKeys.key, keys));
    const byKey = new Map(rows.map((row) => [row.key, row]));
    for (const { key, planQuota } of values.entitlements) {
        const definition = byKey.get(key);
        if (definition?.kind !== 'entitlement') throw invalid(`Unknown entitlement key: ${key}`);
        if (planQuota == null) continue;
        if (planQuota < 0) throw invalid(`Negative quota for ${key}`);
        if (definition.scope !== 'vertical') throw invalid(`${key} cannot carry a quota`);
    }
    for (const { key, value } of values.limits) {
        const definition = byKey.get(key);
        if (definition?.kind !== 'limit') throw invalid(`Unknown limit key: ${key}`);
        if (value < 0) throw invalid(`Negative value for ${key}`);
        if (definition.countingWindow === 'trial_period')
            throw invalid(`${key} belongs only to a trial plan`);
    }
}

/**
 * Validates the declared values and folds the complements into them.
 *
 * @throws ServiceError `PRIVATE_PLAN_INVALID_VALUES` or
 * `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE`
 */
export async function foldDeclaredValues({
    tx,
    vertical,
    values
}: {
    readonly tx: DrizzleClient;
    readonly vertical: Vertical;
    readonly values: DeclaredPrivatePlanValues;
}): Promise<FoldedPrivatePlanValues> {
    await assertDeclaredKeys({ tx, values });
    const complements = await resolveComplements({
        tx,
        vertical,
        complements: values.complements,
        entitlements: values.entitlements.map((item) => item.key)
    });
    const folded = foldPrivatePlanComplements({
        entitlements: values.entitlements.map((item) => ({
            key: item.key,
            planQuota: item.planQuota ?? null
        })),
        limits: values.limits,
        complements
    });
    if (!folded.ok) throw invalid(`The complements overflow the limit ${folded.key}`);
    return { entitlements: folded.entitlements, limits: folded.limits, complements };
}
