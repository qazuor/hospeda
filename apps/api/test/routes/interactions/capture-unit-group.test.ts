/**
 * Unit groups in POST /api/v1/public/interactions (HOS-4128).
 *
 * The REAL service runs over fake models, so what is asserted is what reaches the
 * database: the answer is 202 in every case and proves nothing by itself.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const LISTING_ID = '550e8400-e29b-41d4-a716-446655440000';
const GROUP_ID = '660e8400-e29b-41d4-a716-446655440000';
const FOREIGN_GROUP_ID = '770e8400-e29b-41d4-a716-446655440000';

const mocks = vi.hoisted(() => ({
    insertInteraction: vi.fn(),
    insertUnitGroupView: vi.fn(),
    findGroup: vi.fn(),
    findListing: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        EntityInteractionService: class extends original.EntityInteractionService {
            constructor() {
                super({
                    model: {
                        insertInteraction: mocks.insertInteraction,
                        insertUnitGroupView: mocks.insertUnitGroupView
                    } as never,
                    accommodationModel: { findOne: mocks.findListing } as never,
                    unitGroupModel: { findOne: mocks.findGroup } as never
                });
            }
            override capture(
                input: Parameters<
                    InstanceType<typeof original.EntityInteractionService>['capture']
                >[0]
            ) {
                // The WhatsApp link is signed-in only; the session is not what is under test.
                return super.capture({ ...input, actorUserId: 'viewer' });
            }
        }
    };
});

import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

describe('POST /api/v1/public/interactions with a unit group (HOS-4128)', () => {
    let app: AppOpenAPI;

    const post = (body: Record<string, unknown>) =>
        app.request('/api/v1/public/interactions', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json',
                'user-agent':
                    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
            },
            body: JSON.stringify({ entityType: 'ACCOMMODATION', entityId: LISTING_ID, ...body })
        });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.insertInteraction.mockResolvedValue({ id: 'row' });
        mocks.insertUnitGroupView.mockResolvedValue(1);
        mocks.findListing.mockResolvedValue({
            id: LISTING_ID,
            ownerId: 'owner',
            publicationStatus: 'PUBLISHED',
            deletedAt: null,
            contactInfo: { whatsapp: '+5493442123456' }
        });
        mocks.findGroup.mockImplementation(
            async (where: { id: string; accommodationId: string }) =>
                where.id === GROUP_ID && where.accommodationId === LISTING_ID
                    ? { id: GROUP_ID, deletedAt: null }
                    : null
        );
    });

    it('stores the view and the WhatsApp tap of a group of the listing', async () => {
        const view = await post({ kind: 'UNIT_GROUP_VIEW', unitGroupId: GROUP_ID });
        const tap = await post({ kind: 'WHATSAPP_CLICK', unitGroupId: GROUP_ID });

        expect([view.status, tap.status]).toEqual([202, 202]);
        expect(mocks.insertUnitGroupView).toHaveBeenCalledExactlyOnceWith({
            accommodationId: LISTING_ID,
            unitGroupId: GROUP_ID,
            visitorHash: expect.any(String)
        });
        expect(mocks.insertInteraction).toHaveBeenCalledOnce();
        expect(mocks.insertInteraction.mock.calls[0]?.[0]).toMatchObject({
            kind: 'WHATSAPP_CLICK',
            unitGroupId: GROUP_ID
        });
    });

    it('keeps the WhatsApp tap of a foreign group, without the group', async () => {
        const res = await post({ kind: 'WHATSAPP_CLICK', unitGroupId: FOREIGN_GROUP_ID });

        expect(res.status).toBe(202);
        expect(mocks.insertInteraction).toHaveBeenCalledOnce();
        expect(mocks.insertInteraction.mock.calls[0]?.[0].unitGroupId).toBeUndefined();
    });

    it('drops the view of a foreign group, with the same 202', async () => {
        const res = await post({ kind: 'UNIT_GROUP_VIEW', unitGroupId: FOREIGN_GROUP_ID });

        expect(res.status).toBe(202);
        expect(await res.json()).toMatchObject({ accepted: true });
        expect(mocks.insertUnitGroupView).not.toHaveBeenCalled();
        expect(mocks.insertInteraction).not.toHaveBeenCalled();
    });

    it('does not look for a group on the tap of a common listing', async () => {
        const res = await post({ kind: 'WHATSAPP_CLICK' });

        expect(res.status).toBe(202);
        expect(mocks.findGroup).not.toHaveBeenCalled();
        expect(mocks.insertInteraction).toHaveBeenCalledOnce();
    });

    it.each([
        ['a view without a group', { kind: 'UNIT_GROUP_VIEW' }],
        ['a group on another kind', { kind: 'PHONE_CLICK', unitGroupId: GROUP_ID }],
        [
            'a group on a venue',
            { entityType: 'VENUE', kind: 'WHATSAPP_CLICK', unitGroupId: GROUP_ID }
        ]
    ])('answers 400 VALIDATION_ERROR to %s', async (_name, body) => {
        const res = await post(body);

        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
        expect(mocks.insertInteraction).not.toHaveBeenCalled();
    });
});
