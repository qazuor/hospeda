/**
 * HOS-3765 (AC-23.8): the business panel reads an agreement as one payer with a price and child
 * rows labelled «Por acuerdo» that link to it.
 */
import { InsightsMrrSchema, InsightsSubscriberSchema, SUBSCRIBER_SITUATIONS } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MrrSection } from '@/features/billing-insights/components/MrrSection';
import { SubscribersScreen } from '@/features/billing-insights/components/SubscribersScreen';
import {
    parseSubscriberSearch,
    type SubscriberRow
} from '@/features/billing-insights/hooks/useSubscribers';
import { fetchApi } from '@/lib/api/client';
import { Route as UnpaidRoute } from '@/routes/_authed/clientes/pagos-manuales';
import { customer, mountInsight, pageResponse } from '../billing-insights/insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/features/billing-insights/components/SubscriberSummaryCards', () => ({
    SubscriberSummaryCards: () => null
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/entity-ref/EntityRef', () => ({
    EntityRef: ({ entity }: { entity: { name: string | null } }) => entity.name,
    EntityRefText: ({ entity }: { entity: { name: string | null } }) => entity.name
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    Link: ({
        to,
        params,
        children
    }: {
        to: string;
        params?: Record<string, string>;
        children: React.ReactNode;
    }) => <a href={to.replace('$agreementId', params?.agreementId ?? '')}>{children}</a>
}));

const agreementId = 'be7aa24c-8e7b-4c08-93c9-748b552bd0aa';
const base = {
    customer: { id: customer.id, displayName: 'Ana Test', email: '', deleted: false },
    planId: null,
    plan: null,
    price: null,
    nextAmountMinor: null,
    nextChargeAt: null,
    addonsNextAmountMinor: 0,
    annualMinor: 0,
    internal: false,
    lastCharge: null,
    since: null,
    agreementId
};
const child: SubscriberRow = InsightsSubscriberSchema.parse({
    ...base,
    vertical: 'venue',
    situation: 'VIA_AGREEMENT',
    subscriptionId: 'be7aa24c-8e7b-4c08-93c9-748b552bd0bb',
    paymentMethod: 'AGREEMENT'
});
const payer: SubscriberRow = InsightsSubscriberSchema.parse({
    ...base,
    vertical: null,
    situation: 'PAYING',
    subscriptionId: 'be7aa24c-8e7b-4c08-93c9-748b552bd0cc',
    price: { amountMinor: 150000, currency: 'ARS', cycle: 'monthly' },
    nextAmountMinor: 150000,
    paymentMethod: 'CARD'
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('agreements in the business panel', () => {
    it('labels a child «Por acuerdo», without a price or a missing charge, and links it', async () => {
        vi.mocked(fetchApi).mockResolvedValue(pageResponse([child, payer]) as never);

        render(
            <QueryClientProvider client={client()}>
                <SubscribersScreen
                    search={parseSubscriberSearch({})}
                    onSearch={() => {}}
                />
            </QueryClientProvider>
        );

        const [, childRow, payerRow] = await screen.findAllByRole('row');
        if (!childRow || !payerRow) throw new Error('Missing rows');
        expect(within(childRow).getAllByText(/Por acuerdo/)).toHaveLength(2);
        expect(within(childRow).queryByText('No se cobra')).toBeNull();
        expect(within(childRow).queryByText('Nunca')).toBeNull();
        expect(within(childRow).getByRole('link', { name: 'Ver el acuerdo' })).toHaveAttribute(
            'href',
            `/clientes/acuerdos/${agreementId}`
        );
        expect(within(payerRow).getByText('Acuerdos')).toBeVisible();
        expect(within(payerRow).getByText(/1\.500/)).toBeVisible();
        expect(within(payerRow).getByRole('link', { name: 'Ver el acuerdo' })).toBeVisible();
    });

    it('offers «Por acuerdo» as a situation to filter by', async () => {
        vi.mocked(fetchApi).mockResolvedValue(pageResponse([]) as never);

        render(
            <QueryClientProvider client={client()}>
                <SubscribersScreen
                    search={parseSubscriberSearch({ situation: 'VIA_AGREEMENT' })}
                    onSearch={() => {}}
                />
            </QueryClientProvider>
        );

        expect(SUBSCRIBER_SITUATIONS).toContain('VIA_AGREEMENT');
        expect(await screen.findByRole('combobox', { name: 'Situación' })).toHaveValue(
            'VIA_AGREEMENT'
        );
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0].path).toContain('situation=VIA_AGREEMENT');
    });

    it('shows the agreements group of the monthly revenue', async () => {
        const group = { mrrMinor: 150000, subscriptions: 1 };
        const none = { mrrMinor: 0, subscriptions: 0 };
        vi.mocked(fetchApi).mockResolvedValue({
            status: 200,
            data: InsightsMrrSchema.parse({
                total: { ...group, annualRunRateMinor: 1800000 },
                byKind: { principal: none, addon: none, agreement: group },
                byVertical: [],
                byPlan: [],
                customers: 1,
                leaving: { ...none, unpricedCount: 0 },
                temporaryPromosMinor: 0,
                free: { courtesy: 0, permanentGrant: 0, customers: 0 },
                unpricedCount: 0,
                withoutFirstCharge: 0,
                generatedAt: '2027-01-01T00:00:00.000Z'
            })
        } as never);

        render(
            <QueryClientProvider client={client()}>
                <MrrSection />
            </QueryClientProvider>
        );

        const row = await screen.findByRole('row', { name: /Acuerdos/ });
        expect(within(row).getByText(/1\.500/)).toBeVisible();
    });

    it('names the unpaid row of a payer as an agreement', async () => {
        vi.mocked(fetchApi).mockResolvedValue(
            pageResponse([
                {
                    id: payer.subscriptionId,
                    customer,
                    plan: null,
                    planId: null,
                    vertical: null,
                    state: 'suspended',
                    cause: 'ARREARS',
                    amountMinor: 150000,
                    since: null,
                    suspendsAt: null
                }
            ]) as never
        );

        mountInsight(UnpaidRoute, '/clientes/pagos-manuales');

        expect(await screen.findByRole('cell', { name: 'Acuerdos' })).toBeVisible();
    });
});
