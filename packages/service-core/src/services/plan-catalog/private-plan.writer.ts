/**
 * Inserts one private plan version with everything it grants, in the caller's
 * transaction. Extras 041 refuses a child written by another transaction than
 * its version, or by the same statement.
 */
import {
    type DrizzleClient,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    privatePlanComplements
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import type { FoldedPrivatePlanValues } from './private-plan-values.js';

/**
 * Writes the current version of a private plan and its rows. The caller has
 * already flipped the previous current version off.
 *
 * @returns The new version id
 */
export async function insertPrivatePlanVersion({
    tx,
    planId,
    vertical,
    graceDays,
    inheritsTouristVip,
    values
}: {
    readonly tx: DrizzleClient;
    readonly planId: string;
    readonly vertical: string;
    /** Copied from the base version; ignored inside an agreement. */
    readonly graceDays: number;
    readonly inheritsTouristVip: boolean;
    readonly values: FoldedPrivatePlanValues;
}): Promise<string> {
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId,
            vertical,
            visibility: 'PRIVATE',
            rank: 0,
            sellable: true,
            current: true,
            graceDays,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip
        })
        .returning({ id: planVersions.id });
    if (!version) {
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'No private version was written');
    }
    if (values.entitlements.length > 0) {
        await tx.insert(planVersionEntitlements).values(
            values.entitlements.map(({ key, planQuota }) => ({
                planVersionId: version.id,
                key,
                planQuota,
                trialQuota: planQuota === null ? null : 0
            }))
        );
    }
    if (values.limits.length > 0) {
        await tx
            .insert(planVersionLimits)
            .values(
                values.limits.map(({ key, value }) => ({ planVersionId: version.id, key, value }))
            );
    }
    if (values.complements.length > 0) {
        await tx.insert(privatePlanComplements).values(
            values.complements.map(({ addonVersionId, quantity }) => ({
                planVersionId: version.id,
                addonVersionId,
                quantity
            }))
        );
    }
    return version.id;
}
