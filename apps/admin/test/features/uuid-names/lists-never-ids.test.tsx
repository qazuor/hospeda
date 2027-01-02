/**
 * @file lists-never-ids.test.tsx
 * @description Publications, point-of-interest categories and subscription succession never
 * print an id (HOS-4598: F10, F13, I6).
 */
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SubscriptionDetailScreen } from '@/features/billing-subscriptions/components/SubscriptionDetailScreen';
import { PoiCategoryManager } from '@/features/points-of-interest/components/PoiCategoryManager';
import { UserPublicationsCard } from '@/features/users/components/UserPublicationsCard';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        params,
        children
    }: {
        readonly to: string;
        readonly params?: Record<string, string>;
        readonly children: ReactNode;
    }) => (
        <a
            href={to}
            data-target={Object.values(params ?? {}).join(',')}
        >
            {children}
        </a>
    )
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/entity-form/fields/entity-selects/PoiCategorySelectField', () => ({
    PoiCategorySelectField: ({ onChange }: { readonly onChange: (value: string[]) => void }) => (
        <button
            type="button"
            onClick={() => onChange(['55555555-5555-4555-8555-555555555555'])}
        >
            pick
        </button>
    )
}));

const detail = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('@/features/billing-subscriptions/hooks/useAdminSubscriptionDetail', () => ({
    useAdminSubscriptionDetail: () => ({ isLoading: false, isError: false, data: detail.data })
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { readonly children: ReactNode }) => children
}));
vi.mock('@/features/billing-subscriptions/components/SubscriptionMoneySection', () => ({
    SubscriptionMoneySection: () => null
}));
vi.mock('@/features/billing-subscriptions/components/ManualInstallmentsSection', () => ({
    ManualInstallmentsSection: () => null
}));
vi.mock('@/features/billing-subscriptions/components/LateManualPaymentSection', () => ({
    LateManualPaymentSection: () => null
}));
vi.mock('@/features/billing-subscriptions/components/SubscriptionActionLinks', () => ({
    SubscriptionActionLinks: () => null
}));

const ID = '33333333-3333-4333-8333-333333333333';
const NEXT = '44444444-4444-4444-8444-444444444444';
const PICKED = '55555555-5555-4555-8555-555555555555';

function renderWithClient(node: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const page = (items: readonly unknown[]) => ({
    data: {
        success: true,
        data: { items, pagination: { page: 1, pageSize: 100, total: items.length, totalPages: 1 } }
    },
    status: 200
});

describe('UserPublicationsCard (F13)', () => {
    it('says a publication has no name instead of printing its id', async () => {
        vi.mocked(fetchApi).mockImplementation(async () => page([{ id: ID }]) as never);
        renderWithClient(
            <UserPublicationsCard
                userId="user-1"
                permissions={[PermissionEnum.EVENT_VIEW_ALL, PermissionEnum.POST_VIEW_ALL]}
            />
        );
        expect(
            await screen.findByText('admin-common.entityRef.types.event.unnamed')
        ).toBeInTheDocument();
        expect(
            await screen.findByText('admin-common.entityRef.types.post.unnamed')
        ).toBeInTheDocument();
        expect(screen.queryByText(ID)).not.toBeInTheDocument();
    });
});

describe('PoiCategoryManager (F10)', () => {
    const load = (catalog: () => unknown) =>
        vi
            .mocked(fetchApi)
            .mockImplementation((async ({ path }: { readonly path: string }) =>
                path.includes(`/${ID}/categories`)
                    ? { data: { success: true, data: [] }, status: 200 }
                    : catalog()) as never);

    it.each([
        [
            'could not be read',
            () => {
                throw new Error('catalog down');
            },
            'admin-common.entityRef.loadError'
        ],
        ['does not have it', () => page([]), 'admin-common.entityRef.poiCategory.missing']
    ])('says so when the catalog %s', async (_case, catalog, shown) => {
        load(catalog);
        renderWithClient(<PoiCategoryManager pointOfInterestId={ID} />);
        (await screen.findByRole('button', { name: 'pick' })).click();
        expect(await screen.findByText(shown)).toBeInTheDocument();
        expect(screen.queryByText(PICKED)).not.toBeInTheDocument();
    });
});

describe('Subscription succession (I6)', () => {
    it('links to the other subscriptions without printing their ids', () => {
        detail.data = {
            id: ID,
            status: 'ACTIVE',
            class: 'PRINCIPAL',
            vertical: 'accommodation',
            owner: { id: ID, email: 'a@x.test', displayName: 'Ana', deleted: false },
            plan: { planId: ID, planName: 'Plan', planVersionId: ID },
            cycle: 'monthly',
            paymentMethod: 'CARD',
            createdAt: '2026-01-01T00:00:00.000Z',
            planVersion: { id: ID, current: true, createdAt: '2026-01-01T00:00:00.000Z' },
            price: { amountMinor: 100, currency: 'ARS', cycle: 'monthly' },
            succeedsId: ID,
            succeededById: NEXT,
            pause: null,
            courtesy: null
        };
        renderWithClient(<SubscriptionDetailScreen subscriptionId={ID} />);
        expect(
            screen.getByRole('link', {
                name: 'admin-billing.subscriptionAdmin.detail.viewPrevious'
            })
        ).toHaveAttribute('data-target', ID);
        expect(
            screen.getByRole('link', { name: 'admin-billing.subscriptionAdmin.detail.viewNext' })
        ).toHaveAttribute('data-target', NEXT);
        expect(screen.queryByText(NEXT)).not.toBeInTheDocument();
    });
});
