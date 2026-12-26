/**
 * HOS-4157: the general pending count does not count accommodations.
 *
 * `accommodations` lost its `moderation_state` column in HOS-1641. The query builder
 * drops a condition over an unknown column, so asking the model for PENDING rows counted
 * EVERY accommodation. A mocked model cannot see that: real HTTP stack, real service,
 * real PostgreSQL.
 */
import { destinations, eq, getDb } from '@repo/db';
import {
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

describe('GET /api/v1/admin/moderation/pending-count (HOS-4157)', () => {
    let adminId: string;
    let destinationId: string;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        adminId = (await createOwner()).id;
        destinationId = await createVerticalDestination();
        await getDb()
            .update(destinations)
            .set({ moderationState: ModerationStatusEnum.APPROVED })
            .where(eq(destinations.id, destinationId));
        for (let i = 0; i < 3; i++) {
            await createListing({
                ownerId: adminId,
                destinationId,
                status: PublicationStatusEnum.PUBLISHED
            });
        }
    });
    afterAll(async () => testDb.teardown());

    async function pendingCount() {
        const res = await app.request('/api/v1/admin/moderation/pending-count', {
            headers: actorHeaders({
                id: adminId,
                role: RoleEnum.ADMIN,
                permissions: [
                    PermissionEnum.ACCESS_API_PUBLIC,
                    PermissionEnum.ACCESS_API_PRIVATE,
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.ACCESS_API_ADMIN,
                    PermissionEnum.ACCOMMODATION_MODERATION_CHANGE
                ]
            })
        });
        const body = (await res.json()) as { readonly data?: unknown };
        return { status: res.status, data: body.data };
    }

    it('is 0 with three accommodations and nothing else pending', async () => {
        expect(await pendingCount()).toEqual({
            status: 200,
            data: { total: 0, byEntity: { destinations: 0, posts: 0, events: 0 } }
        });
    });

    it('still counts a pending destination', async () => {
        await getDb()
            .update(destinations)
            .set({ moderationState: ModerationStatusEnum.PENDING })
            .where(eq(destinations.id, destinationId));

        expect(await pendingCount()).toEqual({
            status: 200,
            data: { total: 1, byEntity: { destinations: 1, posts: 0, events: 0 } }
        });
    });
});
