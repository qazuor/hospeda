/**
 * HOS-3247: the status filter sent `lifecycleState`, which the admin list route
 * rejects as an unknown query parameter. The API filters by `status`.
 */
import { OwnerPromotionAdminSearchSchema } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Route } from '../../../../src/routes/_authed/billing/owner-promotions';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/lib/admin-api-access', () => ({ requireAdminPermission: vi.fn() }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, locale: 'en' })
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/table/DataTable', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/table/DataTable')>()),
    DataTable: () => null
}));
vi.mock('@/features/owner-promotions/components/PromotionFormDialog', () => ({
    PromotionFormDialog: () => null
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: object) => ({ options })
}));

/** Query string of the last list request. */
const lastQuery = (): URLSearchParams => {
    const path = fetchApi.mock.calls.at(-1)?.[0]?.path as string;
    return new URLSearchParams(path.split('?')[1]);
};

describe('owner promotions status filter (HOS-3247)', () => {
    it('asks the list for the picked state with a parameter the API accepts', async () => {
        fetchApi.mockResolvedValue({
            data: { data: { items: [], pagination: { total: 0 } } }
        });
        const Page = (Route as unknown as { options: { component: () => ReactNode } }).options
            .component;
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        );

        fireEvent.change(
            screen.getByRole('combobox', {
                name: 'admin-billing.ownerPromotions.filters.allStatuses'
            }),
            { target: { value: 'DRAFT' } }
        );

        await waitFor(() => expect(lastQuery().toString()).toContain('DRAFT'));
        const accepted = Object.keys(OwnerPromotionAdminSearchSchema.shape);
        expect([...lastQuery().keys()].filter((key) => !accepted.includes(key))).toEqual([]);
        expect(lastQuery().get('status')).toBe('DRAFT');
    });
});
