import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscribersScreen } from '@/features/billing-insights/components/SubscribersScreen';
import {
    parseSubscriberSearch,
    type SubscriberRow
} from '@/features/billing-insights/hooks/useSubscribers';
import { cleanUmamiAddress } from '@/lib/analytics/umami-address';
import { fetchApi } from '@/lib/api/client';
import { toRouteTemplate } from '@/lib/sentry/sanitize-event';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/features/billing-insights/components/SubscriberSummaryCards', () => ({
    SubscriberSummaryCards: () => null
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/entity-ref/EntityRef', () => ({
    EntityRef: ({ entity }: { entity: { name: string | null } }) => entity.name
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: { amount?: string }) => params?.amount ?? key.split('.').at(-1),
        tPlural: (_key: string, count: number) => String(count)
    })
}));

const row: SubscriberRow = {
    customer: {
        id: 'a27293a8-60ca-411a-897e-569427480b80',
        displayName: 'Ana Test',
        email: '',
        deleted: false
    },
    vertical: 'accommodation',
    situation: 'PAYING',
    subscriptionId: null,
    planId: null,
    plan: 'Plan Uno',
    price: { amountMinor: 800000, currency: 'ARS', cycle: 'monthly' },
    nextAmountMinor: 800000,
    nextChargeAt: '2026-05-20T15:00:00.000Z',
    addonsNextAmountMinor: 200000,
    annualMinor: null,
    internal: false,
    paymentMethod: 'CARD',
    lastCharge: { amountMinor: 700000, at: '2026-04-20T15:00:00.000Z', source: 'PROVIDER' },
    since: null
};

function answer(items: SubscriberRow[], total = items.length) {
    return {
        status: 200,
        data: {
            items,
            pagination: {
                page: 1,
                pageSize: 20,
                total,
                totalPages: Math.ceil(total / 20),
                hasNextPage: total > 20,
                hasPreviousPage: false
            }
        }
    };
}

function mount(input: Record<string, unknown> = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Harness() {
        const [search, set] = useState(() => parseSubscriberSearch(input));
        return (
            <SubscribersScreen
                search={search}
                onSearch={set}
            />
        );
    }
    return render(
        <QueryClientProvider client={client}>
            <Harness />
        </QueryClientProvider>
    );
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('SubscribersScreen', () => {
    it('shows columns, resolved amounts, last charge and an internal badge', async () => {
        vi.mocked(fetchApi).mockResolvedValue(answer([{ ...row, internal: true }]));
        mount({ includeInternal: true });
        expect(await screen.findByText('Ana Test')).toBeVisible();
        expect(screen.getAllByRole('columnheader')).toHaveLength(8);
        expect(screen.getByText('Plan Uno')).toBeVisible();
        expect(screen.getByText(/8\.000/)).toBeVisible();
        expect(screen.getByText(/2\.000/)).toBeVisible();
        expect(screen.getByText(/7\.000/)).toBeVisible();
        expect(screen.getByText('internal')).toBeVisible();
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0].path).toContain('includeInternal=true');
    });

    it('says an unknown price is unknown, and still shows when it is charged', async () => {
        vi.mocked(fetchApi).mockResolvedValue(
            answer([
                {
                    ...row,
                    situation: 'PRICE_UNKNOWN',
                    price: null,
                    nextAmountMinor: null,
                    addonsNextAmountMinor: 0
                }
            ])
        );
        mount();
        expect(await screen.findByRole('cell', { name: 'PRICE_UNKNOWN' })).toBeVisible();
        expect(screen.getByText('noData')).toBeVisible();
        expect(screen.getByText('20/05/2026')).toBeVisible();
        expect(screen.queryByText('noCharge')).not.toBeInTheDocument();
    });

    it.each([
        'UNPAID',
        'COURTESY',
        'PAUSED',
        'LEAVING',
        'PERMANENT_GRANT',
        'TRIAL',
        'CANCELLED'
    ] as const)('says %s is not charged, whatever date the row kept', async (situation) => {
        vi.mocked(fetchApi).mockResolvedValue(
            answer([
                {
                    ...row,
                    situation,
                    price: null,
                    nextAmountMinor: null,
                    addonsNextAmountMinor: 0,
                    lastCharge: null
                }
            ])
        );
        mount();
        expect(await screen.findAllByText('noCharge')).toHaveLength(2);
        expect(screen.queryByText('20/05/2026')).not.toBeInTheDocument();
        expect(screen.getByText('neverCharged')).toBeVisible();
    });

    it('shows only the add-ons of who pays nothing else', async () => {
        vi.mocked(fetchApi).mockResolvedValue(
            answer([
                {
                    ...row,
                    situation: 'ADDON_ONLY',
                    price: null,
                    nextAmountMinor: null,
                    nextChargeAt: null
                }
            ])
        );
        mount();
        expect(await screen.findByText(/2\.000/)).toBeVisible();
        expect(screen.getAllByText('noData')).toHaveLength(1);
        expect(screen.queryByText('noCharge')).not.toBeInTheDocument();
    });

    it('shows the unfiltered empty state', async () => {
        vi.mocked(fetchApi).mockResolvedValue(answer([]));
        mount();
        expect(await screen.findByText('empty')).toBeVisible();
        expect(screen.queryByText('filteredEmpty')).not.toBeInTheDocument();
    });

    it('offers internal accounts for a filtered empty search and clears URL-controlled filters', async () => {
        vi.mocked(fetchApi).mockResolvedValue(answer([]));
        mount({ q: 'Jane', page: 3 });
        expect(await screen.findByText('filteredEmpty')).toBeVisible();
        expect(screen.getByRole('button', { name: 'includeInternal' })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'clearFilters' }));
        expect(await screen.findByText('empty')).toBeVisible();
        expect(screen.getByRole('searchbox')).toHaveValue('');
        expect(vi.mocked(fetchApi).mock.lastCall?.[0].path).not.toContain('q=');
        expect(vi.mocked(fetchApi).mock.lastCall?.[0].path).toContain('page=1');
    });

    it('round-trips filters, order and page and strips free text from telemetry paths', () => {
        const query =
            '?q=person%40example.test&situation=GRACE&sort=amount&order=desc&page=3&pageSize=25';
        const original = parseSubscriberSearch(Object.fromEntries(new URLSearchParams(query)));
        const encoded = new URLSearchParams();
        for (const [key, value] of Object.entries(original))
            if (value !== undefined) encoded.set(key, String(value));
        expect(parseSubscriberSearch(Object.fromEntries(encoded))).toMatchObject({
            q: 'person@example.test',
            situation: 'GRACE',
            sort: 'amount',
            order: 'desc',
            page: 3,
            pageSize: 25
        });
        const url = `/clientes/suscriptores?${encoded}`;
        expect(cleanUmamiAddress({ value: url })).not.toContain('person');
        expect(toRouteTemplate(url)).toBe('/clientes/suscriptores');
    });

    it('shows loading, retains rows during pagination, and offers retry on failure', async () => {
        vi.mocked(fetchApi)
            .mockResolvedValueOnce(answer([row], 21))
            .mockImplementationOnce(() => new Promise(() => undefined));
        const first = mount();
        expect(screen.getByText('loading')).toBeVisible();
        expect(await screen.findByText('Ana Test')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'next' }));
        expect(screen.getByText('Ana Test')).toBeVisible();
        first.unmount();
        vi.mocked(fetchApi).mockRejectedValue(new Error('failed'));
        mount();
        expect(await screen.findByRole('alert')).toHaveTextContent('loadDataError');
        expect(screen.getByRole('button', { name: 'retry' })).toBeVisible();
    });
});

it('never shows the placeholder name of a closed account (HOS-4624)', async () => {
    const email = `deleted-${row.customer?.id}@pseudonym.invalid`;
    const customer = { id: 'a', displayName: 'deleted-user', email, deleted: true };
    vi.mocked(fetchApi).mockResolvedValue(answer([{ ...row, subscriptionId: 'b', customer }]));
    mount();
    expect(await screen.findByText('deletedUnnamed')).toBeVisible();
    expect(screen.queryByText(/deleted-user/)).not.toBeInTheDocument();
});
