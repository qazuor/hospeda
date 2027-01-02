/** What publishing says and sends about the private plans based on the plan (AC-17.3). */
import type { PlanPublicationConfirmation, PlanVersionContentInput } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanVersionReview } from '@/features/billing-plan-catalog/components/PlanVersionReview';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const PLAN_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const content: PlanVersionContentInput = {
    rank: 1,
    sellable: true,
    trialDays: 14,
    graceDays: 2,
    allowsPause: true,
    inheritsTouristVip: false,
    entitlements: [{ key: 'publish_accommodations' }],
    limits: [{ key: 'max_accommodations', value: 10 }],
    cycles: ['monthly'],
    prices: [{ cycle: 'monthly', amount: 3_500_000 }]
};
const NOBODY = { affectedPlans: [], additions: [], agreementsToNotify: 0 };
const REACHES: PlanPublicationConfirmation['privatePlans'] = {
    affectedPlans: [
        { planId: '33333333-3333-4333-8333-333333333333', name: 'Negociado Norte' },
        { planId: '44444444-4444-4444-8444-444444444444', name: 'Negociado Sur' }
    ],
    additions: [
        { kind: 'LIMIT', key: 'max_accommodations', value: 10 },
        { kind: 'FEATURE', key: 'publish_accommodations', value: null }
    ],
    agreementsToNotify: 2
};
const confirmation = (
    overrides: Partial<PlanPublicationConfirmation> = {}
): PlanPublicationConfirmation => ({
    planId: PLAN_ID,
    vertical: 'accommodation',
    role: null,
    sellable: true,
    currentVersionId: VERSION_ID,
    anchoredCustomers: 0,
    changes: [],
    privatePlans: REACHES,
    prices: [],
    message: 'Revisá los cambios.',
    ...overrides
});

const show = (overrides: Partial<PlanPublicationConfirmation> = {}) =>
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <PlanVersionReview
                planId={PLAN_ID}
                content={content}
                confirmation={confirmation(overrides)}
                onBack={vi.fn()}
                onPublished={vi.fn()}
            />
        </QueryClientProvider>
    );
const publish = () => fireEvent.click(screen.getByRole('button', { name: 'Publicar la versión' }));
const includeSwitch = () =>
    screen.getByRole('switch', { name: 'Aplicar lo nuevo a estos planes privados' });
const reasonField = () => screen.getByLabelText(/Motivo para dejarlos afuera/);
const sentBody = async () => {
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
    return fetchApi.mock.calls[0]?.[0].body;
};

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockReturnValue(new Promise(() => undefined));
});

describe('PlanVersionReview private plans', () => {
    it('lists who gains what and sends the launch to them by default', async () => {
        show();

        expect(screen.getByText('Negociado Norte')).toBeInTheDocument();
        expect(screen.getByText('Negociado Sur')).toBeInTheDocument();
        expect(screen.getByText('Alojamientos publicados: 10')).toBeInTheDocument();
        expect(screen.getByText('Publicar alojamientos')).toBeInTheDocument();
        expect(screen.getByText(/Hay 2 acuerdos vigentes/)).toBeInTheDocument();
        expect(includeSwitch()).toBeChecked();
        expect(screen.queryByLabelText(/Motivo para dejarlos afuera/)).toBeNull();
        publish();

        const body = await sentBody();
        expect(body).toEqual({ ...content, confirmed: true });
    });

    it.each([
        [1, /Hay 1 acuerdo vigente/],
        [0, /No hay acuerdos vigentes con estos planes/]
    ])('counts %i agreements in words that agree', (agreementsToNotify, text) => {
        show({ privatePlans: { ...REACHES, agreementsToNotify } });

        expect(screen.getByText(text)).toBeInTheDocument();
    });

    it.each([
        '',
        'corto',
        '          '
    ])('does not publish without them with the reason %j', async (reason) => {
        show();
        fireEvent.click(includeSwitch());
        fireEvent.change(reasonField(), { target: { value: reason } });

        publish();
        // The request would leave a tick later.
        await act(async () => {});

        expect(screen.getByRole('alert')).toHaveTextContent('entre 10 y 300 caracteres');
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('says an uncapped limit in words', () => {
        show({
            privatePlans: {
                ...REACHES,
                additions: [{ kind: 'LIMIT', key: 'max_accommodations', value: 2147483647 }]
            }
        });

        expect(screen.getByText('Alojamientos publicados: Sin límite')).toBeInTheDocument();
    });

    it('forgets the reason warning once it is edited', () => {
        show();
        fireEvent.click(includeSwitch());
        publish();

        fireEvent.change(reasonField(), { target: { value: 'x' } });

        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('sends the opt-out with its reason', async () => {
        show();
        fireEvent.click(includeSwitch());
        fireEvent.change(reasonField(), { target: { value: '  Se negociaron aparte  ' } });

        publish();

        expect(await sentBody()).toEqual({
            ...content,
            confirmed: true,
            includePrivatePlans: false,
            excludePrivatePlansReason: 'Se negociaron aparte'
        });
    });

    it('locks the choice while publishing', async () => {
        show();

        publish();

        await waitFor(() => expect(includeSwitch()).toBeDisabled());
    });

    it('says nothing when no private plan is touched', () => {
        show({ privatePlans: NOBODY });

        expect(screen.queryByTestId('plan-version-review-private-plans')).toBeNull();
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it('says they keep what they have when something is removed or lowered', async () => {
        show({ privatePlans: NOBODY, privatePlansKeepTheirValues: true });

        expect(screen.getByText(/los planes privados conservan lo que tienen/)).toBeInTheDocument();
        expect(screen.queryByRole('switch')).toBeNull();
        publish();

        expect(await sentBody()).toEqual({ ...content, confirmed: true });
    });

    it('says both when the version adds and removes', () => {
        show({ privatePlansKeepTheirValues: true });

        expect(includeSwitch()).toBeInTheDocument();
        expect(screen.getByText(/conservan lo que tienen/)).toBeInTheDocument();
    });
});
