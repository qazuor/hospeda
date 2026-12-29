/**
 * HOS-4169 / AC-F2-7.1 over real rows: the conversation list narrowed to one registered guest
 * shows that guest only, and never widens what the operator may see.
 */
import { accommodations, conversations, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

let app: ReturnType<typeof initApp>;
let mine: SeededPublicAccommodation;
let foreign: SeededPublicAccommodation;
let guestId: string;
let otherGuestId: string;
let adminHeaders: Record<string, string>;

const list = async (query: string, headers = adminHeaders) =>
    app.request(`/api/v1/admin/conversations?${query}`, { headers });

const found = async (query: string, headers = adminHeaders) => {
    const response = await list(query, headers);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as {
        data: {
            items: Array<{ id: string; userId: string | null; accommodationId: string }>;
            pagination: { total: number };
        };
    };
    return { items: data.items, total: data.pagination.total };
};

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    clearCache();
    mine = await seedPublicAccommodation();
    foreign = await seedPublicAccommodation();
    const extra = await seedPublicAccommodation();
    guestId = (await createMockActorUser({ label: 'guest-filter-one' })).id;
    otherGuestId = (await createMockActorUser({ label: 'guest-filter-two' })).id;
    const admin = await createMockActorUser({ label: 'guest-filter-admin' });
    adminHeaders = buildMockActorHeaders({
        actorId: admin.id,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.CONVERSATION_VIEW_ALL
        ]
    });
    await getDb()
        .insert(conversations)
        .values([
            { accommodationId: mine.id, userId: guestId, status: 'OPEN' },
            { accommodationId: foreign.id, userId: guestId, status: 'CLOSED' },
            { accommodationId: extra.id, userId: guestId, status: 'OPEN' },
            { accommodationId: mine.id, userId: otherGuestId, status: 'OPEN' },
            { accommodationId: foreign.id, userId: otherGuestId, status: 'OPEN' },
            {
                accommodationId: mine.id,
                anonymousName: 'Nobody',
                anonymousEmail: 'nobody@example.test',
                anonymousEmailVerified: true,
                status: 'OPEN'
            }
        ]);
});
afterAll(async () => testDb.teardown());

describe('HOS-4169 conversations of one registered guest', () => {
    it('lists only that guest, in the rows, in the total and on the second page', async () => {
        expect((await found('')).total).toBe(6);

        const first = await found(`guestUserId=${guestId}&pageSize=2&page=1`);
        const second = await found(`guestUserId=${guestId}&pageSize=2&page=2`);

        expect([first.total, second.total]).toEqual([3, 3]);
        const items = [...first.items, ...second.items];
        expect(new Set(items.map((item) => item.id)).size).toBe(3);
        expect(items.map((item) => item.userId)).toEqual([guestId, guestId, guestId]);
    });

    it('narrows the status filter instead of replacing it', async () => {
        const closed = await found(`guestUserId=${guestId}&conversationStatus=CLOSED`);

        expect(closed.total).toBe(1);
        expect(closed.items[0]).toMatchObject({ userId: guestId, accommodationId: foreign.id });
        expect((await found(`guestUserId=${otherGuestId}&conversationStatus=CLOSED`)).total).toBe(
            0
        );
    });

    it('with permission over the own listings only, shows no foreign one', async () => {
        const ownerHeaders = buildMockActorHeaders({
            actorId: mine.ownerId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.CONVERSATION_VIEW_OWN]
        });

        const own = await found(`guestUserId=${guestId}`, ownerHeaders);

        expect(own.total).toBe(1);
        expect(own.items.map((item) => item.accommodationId)).toEqual([mine.id]);
    });

    it('answers 400 to something that is not an id', async () => {
        expect((await list('guestUserId=guest@example.test')).status).toBe(400);
    });

    it.each([
        2, 20
    ])('enriches a page of %i rows with one accommodation-name select', async (pageSize) => {
        const db = getDb();
        const extra = Array.from({ length: 14 }, (_, i) => ({
            accommodationId: mine.id,
            anonymousName: `Guest ${i}`,
            anonymousEmail: `batch-guest-${i}@example.test`,
            status: 'OPEN' as const,
            lastActivityAt: new Date()
        }));
        await db.insert(conversations).values(extra);
        const select = vi.spyOn(db, 'select');
        try {
            const res = await list(`pageSize=${pageSize}`);
            expect(res.status).toBe(200);
            const { data } = await res.json();
            expect(data.items).toHaveLength(pageSize);
            expect(data.items[0]).toMatchObject({
                accommodation: { id: mine.id, vertical: 'accommodation', name: expect.any(String) },
                guest: {
                    anonName: expect.any(String),
                    name: null,
                    email: expect.stringContaining('@example.test')
                },
                unreadCountByOwner: 0
            });
            expect(
                select.mock.calls.filter(([fields]) => fields?.name === accommodations.name)
            ).toHaveLength(1);
        } finally {
            select.mockRestore();
        }
    });
});
