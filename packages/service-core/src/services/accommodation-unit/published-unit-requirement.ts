/**
 * What a unit group cannot lose while guests may see its units (HOS-55, AC-4.11). The rule of what
 * a unit needs is `unit-readiness.ts`; this one only asks whether a change takes some of it away.
 *
 * @module services/accommodation-unit/published-unit-requirement
 */
import { accommodationUnits, and, type DrizzleClient, eq, isNull } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { unitRefusal } from './unit-listing-lock';
import type { UnitGroupMissing } from './unit-readiness';

/**
 * Refuses a change that takes away something a group needs, when some of its units is `PUBLISHED`,
 * even with the listing in draft. A group that was already incomplete can still be edited: only
 * what the change itself takes away counts. A group with only stored or draft units may lose it.
 *
 * The caller holds the listing and the group, so no unit is published in the middle.
 *
 * @param input.unitGroupId - The locked group
 * @param input.before - What it is missing now
 * @param input.after - What it would be missing
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `PUBLISHED_UNIT_REQUIREMENT` with what it would lose
 */
export async function assertPublishedGroupKeeps({
    unitGroupId,
    before,
    after,
    tx
}: {
    readonly unitGroupId: string;
    readonly before: readonly UnitGroupMissing[];
    readonly after: readonly UnitGroupMissing[];
    readonly tx: DrizzleClient;
}): Promise<void> {
    const lost = after.filter((key) => !before.includes(key));
    if (lost.length === 0) return;
    const [published] = await tx
        .select({ id: accommodationUnits.id })
        .from(accommodationUnits)
        .where(
            and(
                eq(accommodationUnits.unitGroupId, unitGroupId),
                eq(accommodationUnits.status, 'PUBLISHED'),
                isNull(accommodationUnits.deletedAt)
            )
        )
        .limit(1);
    if (!published) return;
    throw unitRefusal({
        code: ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT,
        message: 'A group with a published unit cannot lose what its units need',
        details: { missing: lost }
    });
}
