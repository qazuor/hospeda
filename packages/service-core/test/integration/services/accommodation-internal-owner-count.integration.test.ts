/**
 * HOS-3026 against PostgreSQL: the accommodation admin search's
 * `excludeInternalOwners` filter, which the admin dashboard KPI sends so it does
 * not count listings owned by internal test accounts.
 *
 * The unit test only checks that one SQL condition is added; this suite runs it.
 * The management list (no filter) still returns both listings.
 */
import { sql } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import type { Actor, ServiceContext } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    seedAccommodation,
    withServiceTestTransaction
} from './helpers';

const adminActor: Actor = {
    id: '00000000-0000-4000-a000-00000000ad02',
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCOMMODATION_VIEW_ALL]
};

describe('Accommodation admin search excludeInternalOwners (HOS-3026) — real DB', () => {
    let service: AccommodationService;

    beforeAll(() => {
        getServiceTestDb();
        service = new AccommodationService({ logger: createLoggerMock() });
    });

    afterAll(closeServiceTestPool);

    it('leaves out an internal owner only when asked', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const internal = await seedAccommodation(tx);
            const normal = await seedAccommodation(tx);
            await tx.execute(
                sql`UPDATE users SET is_internal_account = true WHERE id = ${internal.userId}`
            );
            const ctx = { tx, hookState: {} } as ServiceContext;
            const ids = { internal: internal.accommodationId, normal: normal.accommodationId };

            // Act
            const filtered = await service.adminList(
                adminActor,
                { excludeInternalOwners: true, pageSize: 100 },
                ctx
            );
            const unfiltered = await service.adminList(adminActor, { pageSize: 100 }, ctx);

            // Assert
            expect(filtered.error).toBeUndefined();
            const filteredIds = (filtered.data?.items ?? []).map((item) => item.id);
            expect(filteredIds).toContain(ids.normal);
            expect(filteredIds).not.toContain(ids.internal);
            expect(unfiltered.error).toBeUndefined();
            const unfilteredIds = (unfiltered.data?.items ?? []).map((item) => item.id);
            expect(unfilteredIds).toEqual(expect.arrayContaining([ids.normal, ids.internal]));
            expect(unfiltered.data?.total).toBe((filtered.data?.total ?? 0) + 1);
        });
    });
});
