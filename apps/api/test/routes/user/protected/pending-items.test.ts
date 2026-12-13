import { PendingItemsService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const USER_ID = '00000000-0000-4000-8000-000000000099';
const URL = '/api/v1/protected/users/me/pending';

const signedIn = {
    authorization: 'Bearer mock-token',
    'user-agent': 'vitest',
    'x-mock-actor-id': USER_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': '[]'
};
const guest = { 'user-agent': 'vitest', accept: 'application/json' };

describe('GET /api/v1/protected/users/me/pending (HOS-2756)', () => {
    let app: AppOpenAPI;
    beforeAll(() => {
        app = initApp();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('answers 200 with the aggregated shape, scoped to the session actor', async () => {
        // Arrange
        const listForActor = vi.spyOn(PendingItemsService.prototype, 'listForActor');
        listForActor.mockResolvedValue({
            total: 4,
            partial: false,
            items: [
                {
                    kind: 'owner_unread_messages',
                    count: 2,
                    href: '/mi-cuenta/consultas-propietario',
                    severity: 'warning'
                },
                {
                    kind: 'benefit_usages_to_confirm',
                    count: 1,
                    href: '/mi-cuenta/usos-de-beneficio',
                    severity: 'warning'
                },
                {
                    kind: 'reviews_to_answer',
                    count: 1,
                    href: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
                    severity: 'info'
                }
            ]
        });

        // Act
        const response = await app.request(URL, { headers: signedIn });

        // Assert
        expect(response.status).toBe(200);
        const body = (await response.json()) as { success: boolean; data: unknown };
        expect(body.success).toBe(true);
        expect(body.data).toMatchObject({ total: 4, partial: false });
        expect((body.data as { items: unknown[] }).items).toHaveLength(3);
        expect(listForActor.mock.calls[0]?.[0].actor.id).toBe(USER_ID);
    });

    it('answers 200 with an empty partial body when the service reports it', async () => {
        vi.spyOn(PendingItemsService.prototype, 'listForActor').mockResolvedValue({
            total: 0,
            items: [],
            partial: true
        });

        const response = await app.request(URL, { headers: signedIn });

        expect(response.status).toBe(200);
        expect(((await response.json()) as { data: unknown }).data).toEqual({
            total: 0,
            items: [],
            partial: true
        });
    });

    it('sends Cache-Control: private, no-store', async () => {
        vi.spyOn(PendingItemsService.prototype, 'listForActor').mockResolvedValue({
            total: 0,
            items: [],
            partial: false
        });

        const response = await app.request(URL, { headers: signedIn });

        expect(response.headers.get('cache-control')).toBe('private, no-store');
    });

    it('answers 401 UNAUTHORIZED to a guest without running any source', async () => {
        const listForActor = vi.spyOn(PendingItemsService.prototype, 'listForActor');

        const response = await app.request(URL, { headers: guest });

        expect(response.status).toBe(401);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
            'UNAUTHORIZED'
        );
        expect(listForActor).not.toHaveBeenCalled();
    });
});
