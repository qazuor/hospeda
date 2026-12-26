/**
 * HOS-3809 (AC-F7b-7.1 / 7.2): `GET /api/v1/admin/accommodation-calendars` through the mounted
 * app. Order, filters and address hiding run against PostgreSQL in `packages/db`
 * (`test/integration/accommodation-calendar-admin-list.integration.test.ts`).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { listForAdmin } = vi.hoisted(() => ({ listForAdmin: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    actual.accommodationCalendarSyncModel.listForAdmin = listForAdmin;
    return actual;
});

import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';

const PATH = '/api/v1/admin/accommodation-calendars';
const ACCOMMODATION_ID = '22222222-2222-4222-8222-222222222222';

const row = {
    id: '33333333-3333-4333-8333-333333333333',
    accommodationId: ACCOMMODATION_ID,
    accommodationName: 'Casa del río',
    accommodationSlug: 'casa-del-rio',
    ownerId: '44444444-4444-4444-8444-444444444444',
    provider: 'AIRBNB',
    status: 'ERROR',
    isActive: true,
    lastSyncAt: new Date('2026-12-10T12:00:00.000Z'),
    lastErrorMessage: 'Request to [dirección oculta] failed'
};

describe('GET /api/v1/admin/accommodation-calendars', () => {
    let app: AppOpenAPI;

    const request = (input: { readonly query?: string; readonly permissions?: string[] } = {}) =>
        app.request(`${PATH}${input.query ?? ''}`, {
            headers: {
                'user-agent': 'vitest',
                ...(input.permissions
                    ? {
                          authorization: 'Bearer mock-token',
                          'x-mock-actor-id': '11111111-1111-4111-8111-111111111111',
                          'x-mock-actor-role': 'ADMIN',
                          'x-mock-actor-permissions': JSON.stringify([
                              'access.panelAdmin',
                              ...input.permissions
                          ])
                      }
                    : {})
            }
        });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        listForAdmin.mockReset();
        // The secret columns are here on purpose: the response must drop them even if a
        // future query selects them.
        listForAdmin.mockResolvedValue({
            items: [
                {
                    ...row,
                    externalCalendarId: 'https://www.airbnb.com/ical/1.ics?s=secret',
                    syncToken: 'secret',
                    accessTokenCiphertext: 'secret',
                    accessTokenIv: 'secret',
                    accessTokenAuthTag: 'secret',
                    refreshTokenCiphertext: 'secret',
                    refreshTokenIv: 'secret',
                    refreshTokenAuthTag: 'secret',
                    tokenScope: 'secret'
                }
            ],
            total: 41
        });
    });

    it('returns the connection without any secret column or address', async () => {
        const response = await request({ permissions: ['accommodation.update.any'] });

        expect(response.status).toBe(200);
        const text = await response.text();
        const { data } = JSON.parse(text);
        expect(data.items).toEqual([{ ...row, lastSyncAt: '2026-12-10T12:00:00.000Z' }]);
        expect(data.pagination).toMatchObject({ page: 1, pageSize: 20, total: 41 });
        expect(text).not.toMatch(/secret|token|ciphertext|authTag|:\/\//i);
    });

    it('passes the filters on, reading isActive=false as false', async () => {
        const query = `?status=ERROR&provider=AIRBNB&accommodationId=${ACCOMMODATION_ID}&isActive=false&page=2&pageSize=5`;

        await request({ query, permissions: ['accommodation.update.any'] });

        expect(listForAdmin).toHaveBeenCalledWith({
            status: 'ERROR',
            provider: 'AIRBNB',
            accommodationId: ACCOMMODATION_ID,
            isActive: false,
            page: 2,
            pageSize: 5
        });
    });

    it('answers 400 to an unknown status', async () => {
        const response = await request({
            query: '?status=BROKEN',
            permissions: ['accommodation.update.any']
        });

        expect(response.status).toBe(400);
        expect(listForAdmin).not.toHaveBeenCalled();
    });

    it('answers 401 to a guest and 403 to a host permission', async () => {
        expect((await request()).status).toBe(401);
        const host = await request({
            permissions: ['accommodation.occupancy.view', 'accommodation.update.own']
        });
        expect(host.status).toBe(403);
        expect(listForAdmin).not.toHaveBeenCalled();
    });
});
