import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    cancellationPreview: vi.fn(),
    cancel: vi.fn(),
    listMine: vi.fn(),
    pricingSituation: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: api }));

import { ResubscribeOffer } from '../../../src/components/account/ResubscribeOffer.client';
import { resolveResubscribeVertical } from '../../../src/lib/billing/resubscribe';

const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';
const PLANS = '/es/suscriptores/planes/';
const ENDED = '2026-12-27T12:00:00.000Z';
const ok = (data: unknown) => ({ ok: true, data });
const cancelled = (extra: object = {}) =>
    ok({
        subscriptionId: SUBSCRIPTION_ID,
        outcome: 'CANCELLED',
        serviceEndsAt: ENDED,
        chargesStopped: true,
        ...extra
    });
const preview = (extra: object) =>
    ok({
        subscriptionId: SUBSCRIPTION_ID,
        vertical: 'accommodation',
        paymentMethod: 'CARD',
        addons: [],
        ...extra
    });
const liveRow = (overrides: object = {}) => ({
    id: '44444444-4444-4444-8444-444444444444',
    vertical: 'accommodation',
    status: 'PENDING_AUTHORIZATION',
    ...overrides
});
const assign = vi.fn();

// The owner's list is parsed by its real schema elsewhere; here only its rows matter.
vi.mock('../../../src/lib/billing/self-cancel', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/billing/self-cancel')>()),
    parseOwnSubscriptions: ({ result }: { result: { ok: boolean; data?: unknown } }) =>
        result.ok ? result.data : null
}));

const open = () => {
    render(
        <ResubscribeOffer
            subscriptionId={SUBSCRIPTION_ID}
            vertical="accommodation"
            planName="Básico"
            plansHref={PLANS}
            locale="es"
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Volver a suscribirme' }));
};
const confirm = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Dar de baja y elegir un plan' }));

describe('P-017 ResubscribeOffer', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubGlobal('location', { ...window.location, assign, reload: vi.fn() });
        api.cancellationPreview.mockResolvedValue(preview({ origin: 'SUSPENDED' }));
        api.cancel.mockResolvedValue(cancelled());
        api.listMine.mockResolvedValue(ok({ subscriptions: [] }));
        api.pricingSituation.mockResolvedValue(ok({ situation: 'CHECKOUT' }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('explains both steps and cancels nothing before the confirmation', () => {
        open();
        const steps = screen.getAllByRole('listitem');
        expect(steps[0]).toHaveTextContent('Damos de baja tu suscripción suspendida (Básico)');
        expect(steps[1]).toHaveTextContent('Te llevamos a los planes');
        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        expect(api.cancel).not.toHaveBeenCalled();
    });

    it('opens the plans only after a cancellation that left nothing live', async () => {
        open();
        confirm();
        await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(PLANS));
        expect(api.cancel).toHaveBeenCalledExactlyOnceWith({
            subscriptionId: SUBSCRIPTION_ID,
            expectedStatus: 'SUSPENDED'
        });
        expect(api.pricingSituation).toHaveBeenCalledWith({ vertical: 'accommodation' });
    });

    it.each([
        ['another subscription in the vertical', [liveRow()], false],
        ['one in another vertical', [liveRow({ vertical: 'venue', status: 'ACTIVE' })], true],
        ['a declined first charge', [liveRow({ status: 'CHARGE_DECLINED' })], true]
    ])('with %s left in the list', async (_label, subscriptions, leaves) => {
        api.listMine.mockResolvedValue(ok({ subscriptions }));
        open();
        confirm();
        if (leaves) {
            await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(PLANS));
        } else {
            expect(await screen.findByTestId('resubscribe-stopped')).toHaveTextContent(
                'no pudimos confirmar que puedas contratar un plan nuevo'
            );
            expect(assign).not.toHaveBeenCalled();
        }
    });

    it.each([
        [
            'the provider did not confirm the old charge is cut',
            () => api.cancel.mockResolvedValue(cancelled({ chargesStopped: false })),
            'Mercado Pago todavía no nos confirmó'
        ],
        [
            'the server does not say whether the charge is cut',
            () => api.cancel.mockResolvedValue(cancelled({ chargesStopped: undefined })),
            'Mercado Pago todavía no nos confirmó'
        ],
        [
            'the service goes on until a date',
            () =>
                api.cancel.mockResolvedValue(
                    cancelled({ outcome: 'SCHEDULED', serviceEndsAt: '2027-01-13T12:00:00.000Z' })
                ),
            '13 de enero de 2027'
        ],
        [
            'the state changed under the cancellation',
            () => api.cancel.mockResolvedValue({ ok: false, error: { status: 409 } }),
            'Tu suscripción cambió'
        ],
        [
            'a late payment reactivated it after the preview',
            () =>
                api.cancel.mockResolvedValue({
                    ok: false,
                    error: {
                        status: 409,
                        reason: 'CANCELLATION_STATUS_CHANGED',
                        details: { currentStatus: 'ACTIVE' }
                    }
                }),
            'Tu suscripción volvió a estar activa'
        ],
        [
            'the owner list cannot be read',
            () => api.listMine.mockResolvedValue({ ok: false, error: { status: 500 } }),
            'no pudimos confirmar que puedas'
        ],
        [
            'the vertical does not admit a signup',
            () =>
                api.pricingSituation.mockResolvedValue(ok({ situation: 'TOURIST_VIP_INHERITED' })),
            'no pudimos confirmar que puedas'
        ]
    ])('stays and offers no second cancellation when %s', async (_label, arrange, text) => {
        arrange();
        open();
        confirm();
        expect(await screen.findByTestId('resubscribe-stopped')).toHaveTextContent(text);
        expect(assign).not.toHaveBeenCalled();
        expect(screen.queryByTestId('resubscribe-confirm')).toBeNull();
    });

    it.each([
        [
            'a server error',
            () => api.cancel.mockResolvedValue({ ok: false, error: { status: 500 } })
        ],
        ['a lost connection', () => api.cancel.mockRejectedValue(new Error('network'))]
    ])('stays and lets them retry after %s', async (_label, arrange) => {
        arrange();
        open();
        confirm();
        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos confirmar la baja');
        expect(assign).not.toHaveBeenCalled();
        expect(screen.getByTestId('resubscribe-confirm')).toBeEnabled();
    });

    it('never cancels a subscription that a late payment reactivated', async () => {
        api.cancellationPreview.mockResolvedValue(
            preview({ origin: 'ACTIVE', serviceEndsAt: '2027-01-13T12:00:00.000Z' })
        );
        open();
        confirm();
        expect(await screen.findByTestId('resubscribe-stopped')).toHaveTextContent(
            'Tu suscripción volvió a estar activa'
        );
        expect(api.cancel).not.toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
    });
});

describe('P-017 resolveResubscribeVertical', () => {
    const row = { status: 'SUSPENDED', paymentMethod: 'CARD', vertical: 'venue', succession: null };
    it.each([
        ['a suspended card payer', row, [], 'venue'],
        ['any other state', { ...row, status: 'GRACE_PERIOD' }, [], null],
        ['a manual payer', { ...row, paymentMethod: 'MANUAL' }, [], null],
        ['an open plan change', { ...row, succession: { checkoutOpen: true } }, [], null],
        ['a granted vertical', row, ['venue'], null],
        ['a vertical with no plans page', { ...row, vertical: 'partner' }, [], null]
    ])('%s', (_label, input, grantedVerticals, expected) => {
        expect(resolveResubscribeVertical({ row: input, grantedVerticals })).toBe(expected);
    });
});
