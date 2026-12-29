import { getDb, partners } from '@repo/db';
import { PartnerContentReviewStateEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { testDb } from '../../e2e/setup/test-database';

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
});
afterAll(() => testDb.teardown());

it('lists and counts only the partners with pending content', async () => {
    const prefix = `review-fixture-${crypto.randomUUID()}`;
    const fixtures = await getDb()
        .insert(partners)
        .values(
            Object.values(PartnerContentReviewStateEnum).map((state) => ({
                slug: `${prefix}-${state}`,
                name: `${prefix}-${state}`,
                contentReviewState: state
            }))
        )
        .returning();
    const headers = {
        'user-agent': 'vitest',
        'x-mock-actor-id': crypto.randomUUID(),
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.PARTNER_MANAGE
        ])
    };
    const response = await initApp().request(
        `/api/v1/admin/partners?search=${prefix}&contentReviewState=pending`,
        { headers }
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items.map((partner: { id: string }) => partner.id)).toEqual([
        fixtures.find((row) => row.contentReviewState === 'pending')?.id
    ]);
    expect(body.data.pagination.total).toBe(1);
});
