import {
    accommodationVideoAssetModel,
    auditLogEntries,
    eq,
    experienceVideoAssetModel,
    getDb,
    venueVideoAssetModel
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

let app: ReturnType<typeof initApp>;
beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
afterAll(() => testDb.teardown());

const fields = ['moderationState', 'reviewedById', 'reviewedAt', 'rejectionReason'];
const ready = { bytes: 10, durationMs: 30_000, width: 1280, height: 720 };

async function seedAsset(entity: string) {
    const input = {
        ownerId: (await createOwner()).id,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.PUBLISHED
    };
    const providerPublicId = `hospeda/test/video/${crypto.randomUUID()}`;
    if (entity === 'accommodations') {
        const listingId = await createListing(input);
        const asset = await accommodationVideoAssetModel.reserveSlot({
            accommodationId: listingId,
            providerPublicId
        });
        if (!asset) throw new Error('Missing video');
        await accommodationVideoAssetModel.markReady({ id: asset.id, ...ready });
        return { listingId, assetId: asset.id };
    }
    const vertical = entity === 'venues' ? VerticalEnum.VENUE : VerticalEnum.EXPERIENCE;
    const model = entity === 'venues' ? venueVideoAssetModel : experienceVideoAssetModel;
    const listingId = await createVerticalListing({ ...input, vertical });
    const asset = await model.reserveSlot({ listingId, providerPublicId });
    if (!asset) throw new Error('Missing video');
    await model.markReady({ id: asset.id, ...ready });
    return { listingId, assetId: asset.id };
}

it.each([
    'accommodations',
    'venues',
    'experiences'
])('%s records only fields written by a video decision', async (entity) => {
    const { listingId, assetId } = await seedAsset(entity);
    const secret = 'Marked private rejection reason';
    for (const [targetId, decision, expectedState, status, expectedFields] of [
        [assetId, 'APPROVED', 'PENDING', 200, fields],
        [assetId, 'REJECTED', 'PENDING', 409, []],
        [crypto.randomUUID(), 'APPROVED', 'PENDING', 404, []],
        [assetId, 'REJECTED', 'APPROVED', 200, fields]
    ] as const) {
        const { id: actorId } = await createOwner();
        const res = await app.request(
            `/api/v1/admin/${entity}/${listingId}/videos/${targetId}/moderation`,
            {
                method: 'PATCH',
                headers: actorHeaders({
                    id: actorId,
                    role: RoleEnum.SUPER_ADMIN,
                    permissions: Object.values(PermissionEnum)
                }),
                body: JSON.stringify({
                    decision,
                    expectedState,
                    ...(decision === 'REJECTED' ? { rejectionReason: secret } : {})
                })
            }
        );
        expect(res.status).toBe(status);
        const rows = (
            await getDb().select().from(auditLogEntries).where(eq(auditLogEntries.actorId, actorId))
        ).filter(({ intentId }) => intentId !== null);
        expect(rows).toMatchObject([
            { actorId, entity, targetId, action: 'moderation', statusCode: status }
        ]);
        expect([...(rows[0]?.changedFields ?? [])].sort()).toEqual([...expectedFields].sort());
        expect(JSON.stringify(rows)).not.toContain(secret);
    }
});
