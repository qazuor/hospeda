import { accommodationMedia, eq, getDb } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { ADMIN_GATE_PERMISSIONS, buildMockActorHeaders } from '../helpers/mock-actor';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

let app: ReturnType<typeof initApp>;
beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
afterAll(() => testDb.teardown());

it.each([false, true])('allows uploader approval (cover proposal: %s)', async (isCoverProposal) => {
    const { id: actorId } = await createOwner();
    const listingId = await createListing({
        ownerId: actorId,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT
    });
    const [photo] = await getDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: listingId,
            url: 'https://example.test/self-approval.jpg',
            sortOrder: 1,
            isCoverProposal,
            uploadedById: actorId,
            moderationState: 'PENDING'
        })
        .returning();
    if (!photo) throw new Error('Missing photo fixture');

    const response = await app.request(
        `/api/v1/admin/listing-photos/${VerticalEnum.ACCOMMODATION}/${photo.id}/moderation`,
        {
            method: 'PATCH',
            headers: buildMockActorHeaders({
                actorId,
                permissions: [...ADMIN_GATE_PERMISSIONS, PermissionEnum.LISTING_MODERATE]
            }),
            body: JSON.stringify({ decision: 'APPROVED' })
        }
    );
    expect(response.status).toBe(200);
    const [saved] = await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.id, photo.id));
    expect(saved).toMatchObject({
        moderationState: 'APPROVED',
        uploadedById: actorId,
        reviewedById: actorId,
        isFeatured: isCoverProposal,
        isCoverProposal: false
    });
});
