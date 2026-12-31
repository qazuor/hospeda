/**
 * @file PlanChangeKeepUnits.test.tsx
 * @description HOS-4122 (AC-16.1): choosing units while asking for a downgrade, and changing the
 * choice while the change waits for its date.
 */
import type { PlanChangeUnitChoice } from '@repo/schemas';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanChangeOffer } from '@/components/account/PlanChangeOffer.client';
import { ScheduledKeepUnits } from '@/components/account/ScheduledKeepUnits.client';
import { unitChoice } from '../../helpers/unit-keep-fixtures';
import { unitListing } from '../../helpers/unit-usage-fixtures';

vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: vi.fn()
}));

const uuid = (n: number) => `123e4567-e89b-42d3-a456-4266141740${String(n).padStart(2, '0')}`;
const EFFECTIVE_AT = '2027-03-15T15:00:00.000Z';
const KEY = 'max_complex_units';

const plan = (n: number, name: string, units: number) => ({
    planId: uuid(n),
    planVersionId: uuid(n + 20),
    slug: `plan-${n}`,
    name,
    description: null,
    pricingOrder: n,
    rank: n,
    trialDays: 0,
    inheritsTouristVip: false,
    entitlements: [],
    family: 'COMPLEX',
    limits: { [KEY]: units },
    billingOptions: [{ id: uuid(n + 40), cycle: 'monthly', amount: 100_000 * n, currency: 'ARS' }]
});

const response = (body: unknown, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => body
});
const ok = (data: unknown) => response({ success: true, data });

const downgraded = {
    outcome: 'DOWNGRADE',
    effectiveAt: EFFECTIVE_AT,
    amountMinor: 100_000,
    surplus: { applicable: false }
};
const refused = response(
    {
        success: false,
        error: {
            code: 'KEEP_SELECTION_INVALID',
            message: 'Plan change rejected',
            reason: 'KEEP_SELECTION_INVALID',
            details: { limitKey: KEY, reason: 'NOT_PUBLISHED' }
        }
    },
    422
);

let posts: Record<string, unknown>[];
let previews: (readonly PlanChangeUnitChoice[])[];
let previewOutcome: 'DOWNGRADE' | 'SUCCESSION';
let answers: ReturnType<typeof response>[];

beforeEach(() => {
    posts = [];
    previews = [[unitChoice({ count: 8, targetLimit: 2 })]];
    previewOutcome = 'DOWNGRADE';
    answers = [ok(downgraded)];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
            if (init?.method === 'POST') {
                posts.push(JSON.parse(init.body as string));
                return answers.shift();
            }
            if (url.includes('/public/plan-catalog'))
                return ok({
                    vertical: 'accommodation',
                    floor: null,
                    trialOffer: null,
                    plans: [plan(3, 'Complejo Básico', 2), plan(4, 'Complejo Pro', 8)]
                });
            if (url.includes('/listing-notices/'))
                return ok({ trialRunning: false, items: [unitListing({ loaded: 8 })] });
            if (url.includes('plan-change-preview')) {
                const units = previews.length > 1 ? previews.shift() : previews[0];
                return ok({
                    outcome: previewOutcome,
                    amountMinor: 100_000,
                    ...(previewOutcome === 'DOWNGRADE'
                        ? { effectiveAt: EFFECTIVE_AT, listingsToUnpublish: 0 }
                        : { firstChargeAt: EFFECTIVE_AT }),
                    ...(units && units.length > 0 ? { units } : {})
                });
            }
            return ok({
                status: 'ACTIVE',
                billingOptionId: uuid(44),
                declaredPayerEmail: 'owner@example.test'
            });
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

const confirmButton = () => screen.getByRole('button', { name: 'Confirmar cambio' });
const box = (name: string) => screen.getByRole('checkbox', { name });
const ids = () => previews[0]![0]!.units.map(({ id }) => id);

async function chooseBasic() {
    render(
        <PlanChangeOffer
            subscriptionId={uuid(99)}
            vertical="accommodation"
            locale="es"
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar de plan' }));
    await screen.findByTestId('plan-change-options');
    const [basic] = screen.getAllByTestId('plan-change-card');
    fireEvent.click(within(basic as HTMLElement).getByRole('button'));
}

describe('choosing units while asking for a downgrade', () => {
    it('shows the list and its date before asking, and sends the choice in one request', async () => {
        await chooseBasic();
        expect(confirmButton()).toBeDisabled();
        await screen.findByTestId('keep-units');
        expect(screen.getByTestId('keep-units-date')).toHaveTextContent('15 de marzo');
        const all = ids();
        fireEvent.click(box('Cabaña 5'));
        fireEvent.click(box('Cabaña 8'));
        expect(posts).toEqual([]);

        fireEvent.click(confirmButton());
        await screen.findByTestId('plan-change-result');

        expect(posts).toHaveLength(1);
        expect(posts[0]?.keepSelection).toEqual({ [KEY]: [all[4], all[7]] });
    });

    it.each([
        ['fewer than the cap', ['Cabaña 8'], (all: string[]) => ({ [KEY]: [all[7]] })],
        ['nothing', [], () => ({ [KEY]: [] })]
    ])('sends %s', async (_label, names, expected) => {
        await chooseBasic();
        await screen.findByTestId('keep-units');
        const all = ids();
        for (const name of names) fireEvent.click(box(name));

        fireEvent.click(confirmButton());
        await screen.findByTestId('plan-change-result');

        expect(posts[0]?.keepSelection).toEqual(expected(all));
    });

    it('carries the choice in the first request when the change goes to Mercado Pago', async () => {
        previewOutcome = 'SUCCESSION';
        const assign = vi.fn();
        vi.stubGlobal('location', { ...window.location, assign });
        answers = [
            ok({
                outcome: 'SUCCESSION',
                subscriptionId: uuid(77),
                checkoutUrl: 'https://mp.test/checkout',
                firstChargeAt: EFFECTIVE_AT,
                creditDays: 0
            })
        ];
        await chooseBasic();
        await screen.findByTestId('keep-units');
        const all = ids();
        fireEvent.click(box('Cabaña 2'));

        fireEvent.click(confirmButton());
        await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('https://mp.test/checkout'));

        expect(posts).toHaveLength(1);
        expect(posts[0]?.keepSelection).toEqual({ [KEY]: [all[1]] });
    });

    it('on a refused choice says so, reads the list again and keeps what still holds', async () => {
        const first = unitChoice({ count: 3, targetLimit: 2 });
        previews = [[first], [{ ...first, units: first.units.slice(1) }]];
        answers = [refused, ok(downgraded)];
        await chooseBasic();
        await screen.findByTestId('keep-units');
        fireEvent.click(box('Cabaña 1'));
        fireEvent.click(box('Cabaña 3'));

        fireEvent.click(confirmButton());

        expect(await screen.findByTestId('plan-change-selection-refused')).toHaveTextContent(
            'La lista cambió mientras elegías. Revisá tu elección y volvé a confirmar.'
        );
        await screen.findByTestId('keep-units');
        expect(screen.queryByRole('checkbox', { name: 'Cabaña 1' })).toBeNull();
        expect(box('Cabaña 3')).toBeChecked();
        fireEvent.click(confirmButton());
        await screen.findByTestId('plan-change-result');
        expect(posts[1]?.keepSelection).toEqual({ [KEY]: [first.units[2]?.id] });
    });

    it('with nothing left over shows no list and asks as before', async () => {
        previews = [[]];
        await chooseBasic();
        await vi.waitFor(() => expect(confirmButton()).toBeEnabled());
        expect(screen.queryByTestId('keep-units')).toBeNull();

        fireEvent.click(confirmButton());

        expect(await screen.findByTestId('plan-change-result')).toHaveTextContent(
            'Tu plan cambia el 15 de marzo de 2027.'
        );
        expect(posts).toHaveLength(1);
        expect(posts[0]?.keepSelection).toEqual({});
    });
});

describe('changing the choice of a queued downgrade', () => {
    it('opens with the saved choice and saves another one on the same option', async () => {
        previews = [[unitChoice({ count: 3, targetLimit: 2, selected: [2] })]];
        render(
            <ScheduledKeepUnits
                subscriptionId={uuid(99)}
                billingOptionId={uuid(43)}
                accountEmail="account@example.test"
                locale="es"
            />
        );

        fireEvent.click(screen.getByRole('button', { name: 'Cambiar cuáles quedan' }));
        await screen.findByTestId('keep-units');
        expect(box('Cabaña 3')).toBeChecked();
        const all = ids();
        fireEvent.click(box('Cabaña 3'));
        fireEvent.click(box('Cabaña 1'));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar la elección' }));

        expect(await screen.findByText('Guardamos tu elección.')).toBeInTheDocument();
        expect(posts).toEqual([
            {
                billingOptionId: uuid(43),
                payerEmail: 'owner@example.test',
                keepSelection: { [KEY]: [all[0]] }
            }
        ]);
    });
});
