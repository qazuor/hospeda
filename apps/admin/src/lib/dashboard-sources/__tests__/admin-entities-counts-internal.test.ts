/**
 * admin.entities.counts resolver: internal test accounts (HOS-3026).
 *
 * The accommodations KPI tile is a list total, so it asks the admin list to
 * leave out listings owned by internal test accounts
 * (`excludeInternalOwners=true`). The other content tiles (destinations,
 * events, posts) have no owning account and keep their plain count path.
 * The users tiles come from `/admin/users/stats`, which excludes internal
 * accounts on the server.
 *
 * @see apps/admin/src/lib/dashboard-sources.ts
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({
    fetchApi: vi.fn()
}));

import { fetchApi } from '@/lib/api/client';
import { type ResolverContext, resolveDataSource } from '@/lib/dashboard-sources';
import '@/lib/dashboard-sources/index';

const mockFetchApi = vi.mocked(fetchApi);

const ctx: ResolverContext = {
    roles: ['ADMIN'],
    userId: 'u-admin-1',
    permissions: ['ACCOMMODATION_VIEW_ALL'],
    scope: 'all'
};

beforeEach(() => {
    mockFetchApi.mockReset();
    mockFetchApi.mockImplementation(async ({ path }: { path: string }) => ({
        status: 200,
        data: path.includes('/admin/users/stats')
            ? { success: true, data: { byRole: { HOST: 2, USER: 3 } } }
            : { success: true, data: { items: [], pagination: { total: 7 } } }
    }));
});

describe('admin.entities.counts resolver (HOS-3026)', () => {
    it('counts accommodations without internal owners, and the rest as before', async () => {
        // Arrange
        const { found, options } = resolveDataSource('admin.entities.counts', ctx);
        expect(found).toBe(true);

        // Act
        await options.queryFn();

        // Assert
        const paths = mockFetchApi.mock.calls.map((call) => (call[0] as { path: string }).path);
        expect(paths).toContain(
            '/api/v1/admin/accommodations?page=1&pageSize=1&excludeInternalOwners=true'
        );
        for (const entity of ['destinations', 'events', 'posts']) {
            expect(paths).toContain(`/api/v1/admin/${entity}?page=1&pageSize=1`);
        }
        expect(paths).toContain('/api/v1/admin/users/stats');
    });

    it('gives every tile a plain text label, which the panel renders as is', async () => {
        // An `{ es, en, pt }` label here crashed the whole dashboard (React error 31).
        const { options } = resolveDataSource('admin.entities.counts', ctx);

        const { kpis } = (await options.queryFn()) as { kpis: { label: unknown }[] };

        expect(kpis.map(({ label }) => label)).toEqual([
            'Alojamientos',
            'Destinos',
            'Eventos',
            'Publicaciones',
            'Turistas',
            'Anfitriones'
        ]);
    });
});
