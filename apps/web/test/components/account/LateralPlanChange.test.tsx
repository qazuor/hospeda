/**
 * @file LateralPlanChange.test.tsx
 * @description HOS-4115 (AC-14.7, AC-14.9, AC-14.14): from a common plan to one for complexes or
 * hotels the change is immediate. The owner picks the common listing that stays, sees the days in
 * their favor and the first charge date, and only then goes to Mercado Pago.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanChangeOffer } from '@/components/account/PlanChangeOffer.client';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { commonListing } from '../../helpers/unit-usage-fixtures';

vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: vi.fn()
}));

const uuid = (n: number) => `123e4567-e89b-42d3-a456-4266141740${String(n).padStart(2, '0')}`;
const KEY = 'max_accommodations';
const CHECKOUT_URL = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=1';
/** What the preview estimates, and what the server then asks Mercado Pago for. */
const ESTIMATED = '2027-05-01T15:00:00.000Z';
const FIRST_CHARGE = '2027-11-20T15:00:00.000Z';

const plan = (n: number, name: string, family: string, listings: number) => ({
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
    family,
    limits: { [KEY]: listings },
    billingOptions: [
        { id: uuid(n + 40), cycle: 'monthly', amount: 100_000 * n, currency: 'ARS' },
        { id: uuid(n + 60), cycle: 'annual', amount: 1_000_000 * n, currency: 'ARS' }
    ]
});
const PLANS = [
    plan(1, 'Básico', 'SINGLE', 1),
    plan(2, 'Premium', 'SINGLE', 10),
    plan(3, 'Complejo Básico', 'COMPLEX', 1),
    plan(4, 'Hotel Básico', 'HOTEL', 1)
];

const response = (body: unknown, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => body
});
const ok = (data: unknown) => response({ success: true, data });
const listings = (count: number, targetLimit = 1) => ({
    limitKey: KEY,
    targetLimit,
    units: Array.from({ length: count }, (_, index) => ({
        id: uuid(80 + index),
        name: `Casa ${index + 1}`
    })),
    selected: []
});
const checkout = (creditDays: number) =>
    ok({
        outcome: 'SUCCESSION',
        subscriptionId: uuid(77),
        checkoutUrl: CHECKOUT_URL,
        firstChargeAt: FIRST_CHARGE,
        creditDays,
        fromCommonPlan: true
    });

let requests: { readonly url: string; readonly body: Record<string, unknown> }[];
let preview: ReturnType<typeof response>;
let answer: ReturnType<typeof response>;
const assign = vi.fn();
const changes = () => requests.filter(({ url }) => url.endsWith('/plan-change'));

beforeEach(() => {
    vi.clearAllMocks();
    requests = [];
    preview = ok({
        outcome: 'SUCCESSION',
        amountMinor: 300_000,
        firstChargeAt: ESTIMATED,
        fromCommonPlan: true,
        listings: listings(10)
    });
    answer = checkout(204);
    vi.stubGlobal('location', { ...window.location, assign });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
            if (init?.method === 'POST') {
                requests.push({ url, body: JSON.parse(init.body ?? '{}') });
                return url.endsWith('/plan-change') ? answer : ok({ outcome: 'OPEN' });
            }
            if (url.includes('/public/plan-catalog'))
                return ok({
                    vertical: 'accommodation',
                    floor: null,
                    trialOffer: null,
                    plans: PLANS
                });
            if (url.includes('/listing-notices/'))
                return ok({ trialRunning: false, items: [commonListing()] });
            if (url.includes('plan-change-preview')) return preview;
            return ok({
                status: 'ACTIVE',
                billingOptionId: uuid(42),
                declaredPayerEmail: 'owner@example.test'
            });
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

const confirmButton = () => screen.getByRole('button', { name: 'Confirmar cambio' });
const goLink = () => screen.findByRole('link', { name: 'Ir a Mercado Pago' });

async function choose(
    planName: string,
    props: {
        readonly promo?: boolean;
        readonly courtesyMonths?: number;
        readonly liveCourtesyMonths?: number;
    } = {},
    { family = 'Complejos', cycle }: { family?: string; cycle?: string } = {}
) {
    render(
        <PlanChangeOffer
            subscriptionId={uuid(99)}
            vertical="accommodation"
            locale="es"
            {...props}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar de plan' }));
    await screen.findByTestId('plan-change-options');
    for (const name of [family, ...(cycle ? [cycle] : [])]) {
        const tab = screen.getByRole('tab', { name: new RegExp(name) });
        fireEvent.pointerDown(tab);
        fireEvent.click(tab);
    }
    const card = (await screen.findAllByTestId('plan-change-card')).find((node) =>
        node.textContent?.includes(planName)
    );
    fireEvent.click(within(card as HTMLElement).getByRole('button'));
}

async function openCheckout() {
    await screen.findByTestId('keep-units');
    fireEvent.click(confirmButton());
    return screen.findByTestId('common-plan-checkout');
}

describe('before asking', () => {
    it('says the change is immediate, without a period end or an estimated date', async () => {
        await choose('Complejo Básico');

        expect(await screen.findByTestId('plan-change-immediate')).toHaveTextContent(
            'El cambio es inmediato: apenas autorices en Mercado Pago vas a poder publicar tus unidades.'
        );
        expect(screen.getByText('Hasta que autorices no cambia nada.')).toBeInTheDocument();
        expect(screen.getByTestId('plan-change-preview')).toHaveTextContent('Complejo Básico');
        expect(screen.getByTestId('plan-change-offer')).not.toHaveTextContent('mayo');
        expect(screen.queryByTestId('plan-change-surplus')).toBeNull();
    });

    it('says it too when the preview cannot be read, and does not let them confirm', async () => {
        preview = response({ success: false }, 500);
        await choose('Hotel Básico', {}, { family: 'Hoteles' });

        expect(await screen.findByTestId('plan-change-immediate')).toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
    });

    it.each([
        [
            'with its date',
            { availableFrom: ESTIMATED },
            'Podés cambiar de plan desde el 1 de mayo de 2027.'
        ],
        ['without a date', {}, 'Todavía no llegó la fecha en que podés cambiar de plan.']
    ])('too close to the next charge says so %s and offers nothing to confirm', async (_case, extra, text) => {
        preview = ok({ outcome: 'UNAVAILABLE', fromCommonPlan: true, ...extra });
        await choose('Complejo Básico', { promo: true });

        expect(await screen.findByTestId('plan-change-too-late')).toHaveTextContent(text);
        expect(screen.queryByTestId('plan-change-immediate')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Confirmar cambio' })).toBeNull();
        expect(screen.queryByTestId('plan-change-payer-email')).toBeNull();
        expect(screen.queryByTestId('plan-change-promo-warning')).toBeNull();
        expect(changes()).toHaveLength(0);
    });

    it('offers to confirm again after going back to another plan', async () => {
        preview = ok({ outcome: 'UNAVAILABLE', fromCommonPlan: true, availableFrom: ESTIMATED });
        await choose('Complejo Básico');
        await screen.findByTestId('plan-change-too-late');
        preview = ok({ outcome: 'SUCCESSION', amountMinor: 1, firstChargeAt: ESTIMATED });

        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        fireEvent.click(
            within((await screen.findAllByTestId('plan-change-card'))[0] as HTMLElement).getByRole(
                'button'
            )
        );

        await waitFor(() => expect(confirmButton()).toBeEnabled());
    });

    it('offers the common listings with their own words, and sends the chosen one', async () => {
        await choose('Complejo Básico');
        const list = await screen.findByTestId('keep-units');

        expect(
            within(list).getByRole('heading', {
                name: 'Elegí qué fichas comunes siguen publicadas'
            })
        ).toBeInTheDocument();
        expect(within(list).getByRole('group', { name: /Fichas comunes/ })).toBeInTheDocument();
        expect(screen.getByTestId('keep-listings-intro')).toHaveTextContent(
            'El plan nuevo permite 1 ficha común publicada y hoy tenés 10. Elegí cuál sigue.'
        );
        expect(list).toHaveTextContent('Si no elegís, quedan las más antiguas.');
        fireEvent.click(screen.getByRole('checkbox', { name: 'Casa 7' }));
        await openCheckout();

        expect(changes()).toHaveLength(1);
        expect(changes()[0]?.body.keepSelection).toEqual({ [KEY]: [uuid(86)] });
    });

    it('tells about the promotion and the gift months that move', async () => {
        await choose('Complejo Básico', { promo: true, courtesyMonths: 2, liveCourtesyMonths: 2 });

        expect(await screen.findByTestId('plan-change-courtesy-kept')).toHaveTextContent(
            'Tus 2 meses de regalo pasan al plan nuevo.'
        );
        expect(screen.getByTestId('plan-change-promo-warning')).toBeInTheDocument();
        expect(screen.queryByTestId('plan-change-courtesy-warning')).toBeNull();
    });

    it('does not promise a balance still deferred from an earlier change', async () => {
        await choose('Complejo Básico', { courtesyMonths: 2 });

        await screen.findByTestId('plan-change-immediate');
        expect(screen.queryByTestId('plan-change-courtesy-kept')).toBeNull();
    });

    it('tells that the gift months are lost with an annual plan', async () => {
        await choose(
            'Complejo Básico',
            { courtesyMonths: 2, liveCourtesyMonths: 2 },
            { cycle: 'Anual' }
        );

        expect(await screen.findByTestId('plan-change-courtesy-warning')).toBeInTheDocument();
        await screen.findByTestId('plan-change-immediate');
        expect(screen.queryByTestId('plan-change-courtesy-kept')).toBeNull();
    });
});

describe('before leaving to Mercado Pago', () => {
    it.each([
        [204, 'Te quedan 204 días a favor. El primer cobro es el 20 de noviembre de 2027.'],
        [1, 'Te queda 1 día a favor. El primer cobro es el 20 de noviembre de 2027.'],
        [0, 'El primer cobro es el 20 de noviembre de 2027.']
    ])('shows the %i days and the date the server answered', async (days, text) => {
        answer = checkout(days);
        await choose('Complejo Básico');

        const step = await openCheckout();

        expect(within(step).getByText(text)).toBeInTheDocument();
        expect(assign).not.toHaveBeenCalled();
    });

    it('takes focus with a title that is described by the figures', async () => {
        await choose('Complejo Básico');
        await openCheckout();

        const title = screen.getByRole('heading', { name: 'Falta autorizar en Mercado Pago' });
        expect(title).toHaveFocus();
        expect(title).toHaveAccessibleDescription(/204 días a favor/);
    });

    it('only the button leaves, and only to the checkout', async () => {
        await choose('Complejo Básico');
        await openCheckout();
        expect(assign).not.toHaveBeenCalled();
        expect(scheduleSubscriptionRefresh).not.toHaveBeenCalled();

        fireEvent.click(await goLink());

        await waitFor(() => expect(assign).toHaveBeenCalledWith(CHECKOUT_URL));
        expect(assign).toHaveBeenCalledTimes(1);
    });

    it('a double tap asks for one change', async () => {
        await choose('Complejo Básico');
        await screen.findByTestId('keep-units');
        const button = confirmButton();
        fireEvent.click(button);
        fireEvent.click(button);
        await screen.findByTestId('common-plan-checkout');

        expect(changes()).toHaveLength(1);
    });

    it('lets them cancel the change there', async () => {
        await choose('Complejo Básico');
        await openCheckout();

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar el cambio de plan' }));

        expect(
            await screen.findByTestId('my-subscription-plan-change-cancelled')
        ).toBeInTheDocument();
        expect(assign).not.toHaveBeenCalled();
    });
});

describe('between common plans', () => {
    it('keeps its texts and goes straight to the payment', async () => {
        preview = ok({ outcome: 'SUCCESSION', amountMinor: 100_000, firstChargeAt: ESTIMATED });
        answer = ok({
            outcome: 'SUCCESSION',
            subscriptionId: uuid(77),
            checkoutUrl: CHECKOUT_URL,
            firstChargeAt: FIRST_CHARGE,
            creditDays: 3
        });
        await choose(
            'Básico',
            { courtesyMonths: 2, liveCourtesyMonths: 2 },
            { family: 'Alojamientos' }
        );

        expect(await screen.findByTestId('plan-change-preview')).toHaveTextContent(
            '1 de mayo de 2027'
        );
        expect(screen.queryByTestId('plan-change-immediate')).toBeNull();
        expect(screen.queryByTestId('plan-change-courtesy-kept')).toBeNull();
        fireEvent.click(confirmButton());

        await waitFor(() => expect(assign).toHaveBeenCalledWith(CHECKOUT_URL));
        expect(screen.queryByTestId('common-plan-checkout')).toBeNull();
    });
});
