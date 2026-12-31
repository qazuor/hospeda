import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { resolveDataSource } from '@/lib/dashboard-sources';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it('loads both dashboard cards with one users-stats request', async () => {
    vi.mocked(fetchApi).mockResolvedValue({
        data: { success: true, data: { items: [], pagination: { total: 0 }, byRole: { USER: 42 } } }
    } as Awaited<ReturnType<typeof fetchApi>>);
    const client = new QueryClient();
    const ctx = { roles: ['ADMIN'], userId: 'staff-1', permissions: [], scope: 'all' } as const;
    const results = await Promise.all(
        ['admin.entities.counts', 'admin.users.stats'].map((id) =>
            client.fetchQuery(resolveDataSource(id, ctx).options)
        )
    );
    expect(results[1]).toEqual({ series: [{ label: 'Turistas', value: 42 }] });
    expect(
        vi
            .mocked(fetchApi)
            .mock.calls.filter(([input]) => input.path === '/api/v1/admin/users/stats')
    ).toHaveLength(1);
});
