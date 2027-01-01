import { SUBSCRIBER_SITUATIONS } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { SubscribersScreen } from '@/features/billing-insights/components/SubscribersScreen';
import { parseSubscriberSearch } from '@/features/billing-insights/hooks/useSubscribers';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => key.split('.').at(-1),
        tPlural: (key: string, count: number) => `${count} ${key.split('.').at(-1)}`
    })
}));
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        search,
        children
    }: {
        to: string;
        search: Record<string, unknown>;
        children: ReactNode;
    }) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(search))
            if (value !== undefined) params.set(key, String(value));
        return <a href={`${to}?${params}`}>{children}</a>;
    }
}));
vi.mock('@/components/entity-ref/EntityRef', () => ({ EntityRef: () => null }));

function mount() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <SubscribersScreen
                search={parseSubscriberSearch({ q: 'text', includeInternal: true, page: 3 })}
                onSearch={vi.fn()}
            />
        </QueryClientProvider>
    );
}

const summary = {
    bySituation: { PAYING: 2, PRICE_UNKNOWN: 1 },
    byVertical: { accommodation: 1, venue: 1 },
    distinctPayingCustomers: 1,
    unfinishedSignups: 4,
    unpricedCount: 1
};

const list = {
    items: [
        {
            customer: null,
            situation: 'PAYING',
            subscriptionId: null,
            plan: 'Plan Uno',
            planId: null,
            nextAmountMinor: null,
            addonsNextAmountMinor: 0,
            nextChargeAt: null,
            lastCharge: null
        }
    ],
    pagination: { total: 1 }
};

it('uses the distinct customer total separately from each vertical count', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/summary') ? summary : list
    }));
    mount();
    expect(await screen.findByText('1 customerCount')).toBeVisible();
    const verticals = within(screen.getByRole('list', { name: 'byVertical' }));
    expect(verticals.getByText('accommodation: 1 subscriberCount')).toBeVisible();
    expect(verticals.getByText('venue: 1 subscriberCount')).toBeVisible();
    expect(screen.getByText('4 signupCount')).toBeVisible();
});

it('links each situation to a fresh subscriber list without other filters or internal accounts', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/summary') ? summary : list
    }));
    mount();
    expect(await screen.findByText('2 subscriberCount')).toBeVisible();
    for (const situation of SUBSCRIBER_SITUATIONS) {
        const link = screen.getByRole('link', { name: new RegExp(`^${situation} `) });
        const href = new URL(link.getAttribute('href') ?? '', 'https://example.test');
        expect(href.pathname).toBe('/clientes/suscriptores');
        expect(href.searchParams.get('situation')).toBe(situation);
        expect(href.searchParams.get('includeInternal')).toBe('false');
        expect(href.searchParams.get('page')).toBe('1');
        expect(href.searchParams.has('q')).toBe(false);
    }
});

it('offers retry for an unavailable summary without hiding working list rows', async () => {
    const read = vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path.endsWith('/summary')) throw new Error('summary down');
        return { status: 200, data: list };
    });
    read.mockClear();
    mount();
    expect(await screen.findByText('Plan Uno')).toBeVisible();
    const cards = within(screen.getByRole('region', { name: 'summary' }));
    const retry = await cards.findByRole('button', { name: 'retry' });
    expect(cards.getAllByText('noData')).toHaveLength(SUBSCRIBER_SITUATIONS.length + 2);
    expect(cards.queryByText('0 subscriberCount')).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(read.mock.calls.filter(([input]) => input.path.endsWith('/summary'))).toHaveLength(2);
});
