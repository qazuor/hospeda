import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPlanChangeScreen } from '@/features/billing-plan-change/components/BillingPlanChangeScreen';
import { planChangeOptionsPath } from '@/features/billing-plan-change/hooks/useBillingPlanChange';
import { ApiError } from '@/lib/errors';
import {
    currentId,
    id,
    inspection,
    nothingToChoose,
    option,
    press,
    targetId
} from './plan-change-screen.fixtures';

const fetchApi = vi.fn();
vi.mock('@/lib/api/client', () => ({ fetchApi: (...args: unknown[]) => fetchApi(...args) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN]
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock(
    '@/hooks/use-translations',
    async () => (await import('./translations-mock')).translationsMock
);
beforeEach(() => {
    fetchApi.mockReset();
});

describe('HOS-4488 admin: complexes and hotels', () => {
    const oldest = '11111111-1111-4111-8111-111111111111';
    const newer = '22222222-2222-4222-8222-222222222222';
    const unit = '33333333-3333-4333-8333-333333333333';
    const listings = {
        limitKey: 'max_accommodations',
        targetLimit: 1,
        units: [
            { id: oldest, name: 'Ficha vieja' },
            { id: newer, name: 'Ficha nueva' }
        ],
        selected: []
    };
    const fromCommon = {
        outcome: 'SUCCESSION',
        amountMinor: 20000,
        firstChargeAt: '2026-12-01T00:00:00.000Z',
        fromCommonPlan: true,
        listings
    };
    const posts = () =>
        fetchApi.mock.calls
            .map(([input]) => input as { method?: string; body?: Record<string, unknown> })
            .filter((input) => input.method === 'POST');
    const reads = () =>
        fetchApi.mock.calls.filter(([input]) =>
            (input as { path: string }).path.includes('/plan-change-preview')
        );

    /** Renders the screen with one DOWN destination and picks it. */
    async function choose(args: {
        readonly preview?: () => Promise<unknown>;
        readonly post?: () => Promise<unknown>;
        readonly timing?: 'IMMEDIATE' | 'PERIOD_END';
        readonly vertical?: string;
        readonly status?: string;
    }) {
        const { timing = 'IMMEDIATE', vertical = 'accommodation', status = 'ACTIVE' } = args;
        fetchApi.mockImplementation((input: { method?: string; path: string }) => {
            if (input.method === 'POST')
                return (
                    args.post?.() ??
                    Promise.resolve({ data: { data: { outcome: 'REGRET', amountMinor: 0 } } })
                );
            if (input.path.includes('/plan-change-preview'))
                return args.preview?.() ?? Promise.resolve({ data: fromCommon });
            if (input.path === planChangeOptionsPath(id))
                return Promise.resolve({
                    data: {
                        data: {
                            subscriptionId: id,
                            vertical,
                            nextChargeAt: '2026-12-01T03:00:00.000Z',
                            currentCycle: 'monthly',
                            options: [
                                option(currentId, 'Professional', true),
                                {
                                    ...option(targetId, 'Basic', false, 'owner-basico', 20000),
                                    timing
                                }
                            ]
                        }
                    }
                });
            return Promise.resolve({ data: { data: { ...inspection, status } } });
        });
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <BillingPlanChangeScreen subscriptionId={id} />
            </QueryClientProvider>
        );
        if (status !== 'ACTIVE') return;
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
    }
    const confirmation = () => screen.getByTestId('billing-plan-change-confirmation').textContent;
    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

    it('announces a downgrade the server calls immediate as a new checkout', async () => {
        await choose({ timing: 'IMMEDIATE' });
        await press(es.subscriptionPlanChange.review);
        expect(confirmation()).toContain(es.subscriptionPlanChange.previewNeedsCheckout);
        expect(confirmation()).not.toContain('cierre del ciclo');
        expect(screen.getByTestId('billing-plan-change-from-common').textContent).toBe(
            es.subscriptionPlanChange.fromCommonPlan
        );
    });

    it('lists what is left over, stops at the cap and sends what was ticked', async () => {
        await choose({});
        await screen.findByTestId('plan-change-keep');
        fireEvent.click(box('Ficha nueva'));
        expect(box('Ficha vieja').disabled).toBe(true);
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({ max_accommodations: [newer] });
    });

    it('sends the empty list when nothing is ticked on an immediate change', async () => {
        await choose({});
        await screen.findByTestId('plan-change-keep');
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]?.body?.keepSelection).toEqual({ max_accommodations: [] });
    });

    const queuedUnits = (selected: string[]) => () =>
        Promise.resolve({
            data: {
                ...nothingToChoose,
                units: [
                    {
                        limitKey: 'max_complex_units',
                        targetLimit: 1,
                        units: [
                            {
                                id: unit,
                                name: 'Cabaña 1',
                                listingName: 'Del Río',
                                unitNoun: 'CABIN'
                            }
                        ],
                        selected
                    }
                ]
            }
        });
    async function confirmAndReadBody() {
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        await waitFor(() => expect(posts()).toHaveLength(1));
        return posts()[0]?.body;
    }

    it('sends the stored choice that arrives ticked on a queued downgrade', async () => {
        await choose({ timing: 'PERIOD_END', preview: queuedUnits([unit]) });
        await screen.findByTestId('plan-change-keep');
        expect(box('Cabaña 1 · Del Río').checked).toBe(true);
        expect((await confirmAndReadBody())?.keepSelection).toEqual({
            max_complex_units: [unit]
        });
    });

    it.each([
        ['nothing was ticked', []],
        ['the stored choice was cleared', [unit]]
    ])('leaves the choice out of a queued downgrade when %s', async (_name, selected) => {
        await choose({ timing: 'PERIOD_END', preview: queuedUnits(selected) });
        await screen.findByTestId('plan-change-keep');
        if (selected.length) fireEvent.click(box('Cabaña 1 · Del Río'));
        expect(await confirmAndReadBody()).not.toHaveProperty('keepSelection');
    });

    it.each(['venue', 'experience'])('asks nothing more for %s', async (vertical) => {
        await choose({ vertical, timing: 'PERIOD_END' });
        expect(await confirmAndReadBody()).not.toHaveProperty('keepSelection');
        expect(reads()).toHaveLength(0);
    });

    it('sends the empty choice on an immediate change of another vertical', async () => {
        await choose({ vertical: 'venue', timing: 'IMMEDIATE' });
        expect((await confirmAndReadBody())?.keepSelection).toEqual({});
    });

    it('drops the refusal of one option when another is chosen', async () => {
        await choose({
            post: () =>
                Promise.reject(
                    new ApiError('Refused', {
                        status: 409,
                        body: {
                            success: false,
                            error: { code: 'CONFLICT', reason: 'GRACE_PERIOD' }
                        }
                    })
                )
        });
        await screen.findByTestId('plan-change-keep');
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.subscriptionPlanChange.gracePeriod
        );
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: '' }
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not confirm until what is left over was read, and offers to retry', async () => {
        let fail = true;
        await choose({
            preview: () =>
                fail
                    ? Promise.reject(new ApiError('Boom', { status: 500 }))
                    : Promise.resolve({ data: fromCommon })
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.subscriptionPlanChange.keep.loadError
        );
        expect(
            screen.getByRole('button', { name: es.subscriptionPlanChange.review })
        ).toBeDisabled();
        fail = false;
        fireEvent.click(screen.getByRole('button', { name: es.subscriptionPlanChange.keep.retry }));
        await screen.findByTestId('plan-change-keep');
        await press(es.subscriptionPlanChange.review);
    });

    it.each([
        ['KEEP_SELECTION_INVALID', 422, {}, es.subscriptionPlanChange.keepSelectionInvalid],
        ['GRACE_PERIOD', 409, {}, es.subscriptionPlanChange.gracePeriod],
        ['SUCCESSION_IN_PROGRESS', 409, {}, es.subscriptionPlanChange.successionInProgress],
        [
            'CHANGE_WINDOW_TOO_SHORT',
            409,
            { availableFrom: '2026-12-03T15:00:00.000Z' },
            es.subscriptionPlanChange.windowTooShort.replace('{date}', '03/12/2026')
        ]
    ])('explains %s and keeps what was chosen', async (reason, status, details, message) => {
        await choose({
            post: () =>
                Promise.reject(
                    new ApiError('Refused', {
                        status,
                        body: {
                            success: false,
                            error: { code: 'CONFLICT', reason, details }
                        }
                    })
                )
        });
        await screen.findByTestId('plan-change-keep');
        fireEvent.click(box('Ficha nueva'));
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.note), {
            target: { value: 'Pidió por teléfono' }
        });
        await press(es.subscriptionPlanChange.review);
        await press(es.subscriptionPlanChange.confirm);
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
        expect(box('Ficha nueva').checked).toBe(true);
        expect(
            (screen.getByLabelText(es.subscriptionPlanChange.destination) as HTMLSelectElement)
                .value
        ).toBe(targetId);
        expect(
            (screen.getByLabelText(es.subscriptionPlanChange.note) as HTMLTextAreaElement).value
        ).toBe('Pidió por teléfono');
    });

    it('says from when a change too close to the next charge is offered', async () => {
        await choose({
            preview: () =>
                Promise.resolve({
                    data: {
                        outcome: 'UNAVAILABLE',
                        fromCommonPlan: true,
                        availableFrom: '2026-12-03T15:00:00.000Z'
                    }
                })
        });
        expect(
            (await screen.findByTestId('billing-plan-change-available-from')).textContent
        ).toContain('03/12/2026');
    });

    it.each([
        ['PAUSED', es.subscriptionPlanChange.paused],
        ['GRACE_PERIOD', es.subscriptionPlanChange.gracePeriod]
    ])('explains why a %s subscription has no form', async (status, message) => {
        await choose({ status });
        expect(await screen.findByText(message)).toBeTruthy();
        expect(screen.queryByLabelText(es.subscriptionPlanChange.destination)).toBeNull();
    });
});
