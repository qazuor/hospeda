import { RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import {
    GRANTS,
    meta,
    up
} from '../../src/data-migrations/0209-hos-2637-newsletter-schedule-permissions.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { ROLE_PERMISSIONS } from '../../src/required/rolePermissions.seed.js';

it('matches the required baseline and tolerates grants already present', async () => {
    const expected = [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN].flatMap((role) =>
        ROLE_PERMISSIONS[role]
            .filter((permission) => permission.startsWith('newsletter.schedule.'))
            .map((permission) => ({ role, permission }))
    );
    const returning = vi.fn().mockResolvedValueOnce(GRANTS).mockResolvedValueOnce([]);
    const onConflictDoNothing = vi.fn(() => ({ returning }));
    const values = vi.fn(() => ({ onConflictDoNothing }));
    const insert = vi.fn(() => ({ values }));
    const ctx = { db: { insert } } as unknown as SeedMigrationCtx;

    const first = await up(ctx);
    const repeated = await up(ctx);

    expect(meta).toMatchObject({ group: 'required', destructive: false });
    expect(GRANTS).toHaveLength(6);
    expect(GRANTS).toEqual(expect.arrayContaining(expected));
    expect(values).toHaveBeenCalledWith(GRANTS);
    expect(onConflictDoNothing).toHaveBeenCalledTimes(2);
    expect(first.counts).toEqual({ granted: 6, alreadyPresent: 0 });
    expect(repeated.counts).toEqual({ granted: 0, alreadyPresent: 6 });
});
