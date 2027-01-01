import { type EntityRef, PermissionEnum } from '@repo/schemas';
import { resolveEntityRefs } from '@repo/service-core';

const permissionsByType = {
    accommodation: PermissionEnum.ACCOMMODATION_VIEW_ALL,
    venue: PermissionEnum.VENUE_VIEW_ALL,
    experience: PermissionEnum.EXPERIENCE_VIEW_ALL
} as const;

/** Attach references to an already authorized page without widening listing visibility. */
export async function nameListingTargets<Row>({
    rows,
    targetOf,
    permissions
}: {
    readonly rows: readonly Row[];
    readonly targetOf: (row: Row) => {
        readonly type: keyof typeof permissionsByType;
        readonly id: string;
    };
    readonly permissions: readonly PermissionEnum[];
}): Promise<(Row & { target: EntityRef })[]> {
    const targets = rows.map(targetOf);
    const canRead = ({ type }: ReturnType<typeof targetOf>) =>
        permissions.includes(permissionsByType[type]);
    const { refFor } = await resolveEntityRefs({ refs: targets.filter(canRead) });
    return rows.map((row, index) => {
        const target = targets[index];
        if (!target) throw new Error('Missing listing target');
        return {
            ...row,
            target: canRead(target)
                ? refFor(target)
                : { ...target, status: 'forbidden', name: null, context: [] }
        };
    });
}
