import { accommodationMedia, auditLogEntries, eq, getDb } from '@repo/db';
import {
    AccommodationMediaSchema,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { composeAccommodationMedia } from '../../../../../packages/service-core/src/services/accommodation/accommodation.media-compose';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createDestination,
    createListing,
    createOwner
} from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/utils/listing-publication/ports', async (original) => {
    const actual = await original<typeof import('../../../src/utils/listing-publication/ports')>();
    return {
        ...actual,
        getListingPublicationPorts: () => ({ afterCommit: { revalidate: vi.fn() } })
    };
});

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
afterAll(() => testDb.teardown());

it('records effective fields only on committed decisions', async () => {
    const app = initApp();
    const { id: actorId } = await createOwner();
    const listingId = await createListing({
        ownerId: actorId,
        destinationId: await createDestination(),
        status: PublicationStatusEnum.DRAFT
    });
    const [other, own, selfApproved] = await getDb()
        .insert(accommodationMedia)
        .values(
            [null, actorId, actorId].map((uploadedById, sortOrder) => ({
                accommodationId: listingId,
                sortOrder,
                uploadedById,
                url: `https://example.test/${sortOrder}.jpg`,
                moderationState: 'PENDING' as const
            }))
        )
        .returning();
    if (!other || !own || !selfApproved) throw new Error('Missing photo fixtures');
    const missing = crypto.randomUUID();
    for (const [id, decision, status, fields] of [
        [selfApproved.id, 'APPROVED', 200, ['moderationState', 'reviewedAt', 'reviewedById']],
        [missing, 'APPROVED', 404, []],
        [other.id, 'APPROVED', 200, ['moderationState', 'reviewedAt', 'reviewedById']],
        [other.id, 'REJECTED', 409, []],
        [
            own.id,
            'REJECTED',
            200,
            ['moderationState', 'rejectionReason', 'reviewedAt', 'reviewedById']
        ]
    ] as const) {
        const response = await app.request(
            `/api/v1/admin/listing-photos/accommodation/${id}/moderation`,
            {
                method: 'PATCH',
                headers: actorHeaders({
                    id: actorId,
                    role: RoleEnum.ADMIN,
                    permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.LISTING_MODERATE]
                }),
                body: JSON.stringify({
                    decision,
                    ...(decision === 'REJECTED' ? { rejectionReason: 'Test reason' } : {})
                })
            }
        );
        expect(response.status).toBe(status);
        const rows = await getDb()
            .select()
            .from(auditLogEntries)
            .where(eq(auditLogEntries.actorId, actorId));
        const entry = rows.find((row) => row.targetId === id && row.statusCode === status);
        expect(entry).toMatchObject({ actorId, targetId: id, statusCode: status });
        expect([...(entry?.changedFields ?? [])].sort()).toEqual([...fields].sort());
    }
    const [approved] = await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.id, other.id));
    const [rejected] = await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.id, own.id));
    expect(approved).toMatchObject({
        moderationState: 'APPROVED',
        reviewedById: actorId,
        reviewedAt: expect.any(Date),
        rejectionReason: null
    });
    expect(rejected).toMatchObject({
        moderationState: 'REJECTED',
        reviewedById: actorId,
        reviewedAt: expect.any(Date),
        rejectionReason: 'Test reason'
    });
    if (!approved || !rejected) throw new Error('Missing persisted decisions');
    const gallery = composeAccommodationMedia({
        rows: [approved, rejected].map((row) => AccommodationMediaSchema.parse(row))
    }).gallery;
    expect(gallery?.map(({ url }) => url)).toEqual([approved.url]);
});
