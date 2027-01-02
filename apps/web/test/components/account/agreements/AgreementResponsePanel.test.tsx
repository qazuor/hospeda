import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreedPlanCard } from '../../../../src/components/account/agreements/AgreedPlanCard.client';
import { AgreementResponsePanel } from '../../../../src/components/account/agreements/AgreementResponsePanel.client';
import {
    agreementEntry,
    agreementPayer,
    openInstallment
} from '../../../lib/billing/agreed-plan-fixture';

const api = vi.hoisted(() => ({
    adjustment: vi.fn(),
    interest: vi.fn(),
    continuationPreview: vi.fn(),
    continueWithout: vi.fn(),
    authorize: vi.fn(),
    refresh: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: api }));
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: api.refresh
}));
vi.mock('@/lib/billing/use-remembered-payer-email', () => ({
    useRememberedPayerEmail: () => ({ rememberedEmail: null })
}));
const entry = () => agreementEntry({ canRespond: true, responseState: 'READY' });
const preview = () => ({
    versionId: entry().version.versionId,
    itemsForgone: { lines: entry().version.lines, items: entry().version.items },
    billingConsequences: [
        'SEPARATE_SUBSCRIPTIONS',
        'PUBLIC_PRICES_APPLY',
        'BILLING_DATES_MAY_DIFFER'
    ],
    comparison: null
});
function show(value = entry(), locale: 'es' | 'en' | 'pt' = 'es') {
    return render(
        <AgreementResponsePanel
            entry={value}
            locale={locale}
            accountEmail="owner@example.test"
        />
    );
}
beforeEach(() => {
    vi.resetAllMocks();
    api.continuationPreview.mockResolvedValue({ ok: true, data: preview() });
    api.adjustment.mockResolvedValue({
        ok: true,
        data: {
            requestId: '33333333-3333-4333-8333-333333333333',
            createdAt: '2027-01-01T00:00:00Z'
        }
    });
    api.interest.mockResolvedValue({ ok: true, data: { recorded: true } });
});

describe('AgreementResponsePanel', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('renders three choices without rejection or price claims in %s', (locale) => {
        const { container } = show(entry(), locale);
        expect(screen.getAllByRole('button')).toHaveLength(3);
        expect(container.textContent).not.toMatch(
            /rechaz|reject|recus|rejeit|ahorr|saving|economi|1[.,]234/iu
        );
    });
    it('records interest without checkout when titles prevent activation, including on return from MP', async () => {
        show({
            ...entry(),
            responseState: 'WAITING_FOR_TITLES',
            payer: { ...agreementPayer('PENDING_AUTHORIZATION'), checkoutPending: true },
            authorize: { allowed: false, reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Me interesa' }));
        await screen.findByText(/Le avisamos al equipo/);
        expect(api.interest).toHaveBeenCalledWith(
            expect.objectContaining({
                agreementId: entry().agreementId,
                versionId: entry().version.versionId,
                requestId: expect.any(String)
            })
        );
        expect(api.authorize).not.toHaveBeenCalled();
        expect(screen.queryByLabelText(/Mercado Pago/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Seguir sin acuerdo' })).toBeEnabled();
        expect(api.refresh).not.toHaveBeenCalled();
    });
    it('opens existing card authorization without authorizing on accept', () => {
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        expect(screen.getByRole('button', { name: 'Autorizar' })).toBeEnabled();
        expect(api.authorize).not.toHaveBeenCalled();
    });
    it.each([
        false,
        true
    ])('MANUAL lapsed=%s retains all choices after adjustment; accept opens instructions or contact', async (lapsed) => {
        const value = entry();
        value.version.paymentMethod = 'MANUAL';
        value.authorize = null;
        value.installmentLapsed = lapsed;
        value.openInstallment = lapsed ? null : openInstallment;
        value.howToPay = lapsed ? null : 'Transfer reference 543';
        render(
            <AgreedPlanCard
                initialEntries={[value]}
                locale="es"
                accountEmail="owner@example.test"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Quiero ajustar algo' }));
        fireEvent.change(screen.getByLabelText('Contanos qué cambiarías'), {
            target: { value: '  <b>Different dates</b>  ' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Enviar pedido' }));
        await screen.findByText(/Tu pedido fue enviado/);
        expect(api.adjustment).toHaveBeenCalledWith(
            expect.objectContaining({
                message: '<b>Different dates</b>',
                versionId: value.version.versionId
            })
        );
        expect(screen.getByRole('button', { name: 'Seguir sin acuerdo' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Quiero ajustar algo' })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        const dialog = within(screen.getByRole('dialog'));
        if (lapsed) {
            expect(dialog.getByRole('link', { name: /Contactá/ })).toHaveAttribute(
                'href',
                '/es/contacto/'
            );
            expect(dialog.queryByText(/Transfer reference|Cómo pagar|Primera cuota/)).toBeNull();
        } else expect(dialog.getByText('Transfer reference 543')).toBeVisible();
        expect(api.authorize).not.toHaveBeenCalled();
    });
    it('shows persisted adjustment confirmation on reload', () => {
        show({
            ...entry(),
            adjustmentRequests: [
                {
                    requestId: '33333333-3333-4333-8333-333333333333',
                    createdAt: '2027-01-01T00:00:00Z',
                    message: 'Please adjust'
                }
            ]
        });
        expect(screen.getByText(/Tu pedido fue enviado/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Seguir sin acuerdo' })).toBeVisible();
    });
    it('requires confirmation and renders only actual consequences with a null comparison', async () => {
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        await screen.findByText(/Estadía especial/);
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.getByText('Más fotos × 2')).toBeVisible();
        expect(dialog.getByText('Sesión de fotos')).toBeVisible();
        expect(dialog.getByText('Los cobros pueden caer en fechas distintas.')).toBeVisible();
        expect(dialog.queryByText('Tus cobros tienen fechas distintas.')).toBeNull();
        expect(screen.getByRole('dialog').textContent).not.toMatch(/ahorr|más por|ARS|\$/i);
        expect(api.continueWithout).not.toHaveBeenCalled();
        api.continueWithout.mockResolvedValue({ ok: true, data: { status: 'WITHDRAWN' } });
        fireEvent.click(dialog.getByRole('button', { name: 'Confirmar y seguir sin acuerdo' }));
        await screen.findByText(/Ya podés continuar sin el acuerdo/);
        expect(api.continueWithout).toHaveBeenCalledWith(
            expect.objectContaining({ confirmed: true, versionId: entry().version.versionId })
        );
        expect(api.refresh).toHaveBeenCalledWith({ delayMs: 0 });
    });
    it.each([
        [
            'es',
            'monthly',
            'Seguir sin acuerdo',
            /Con los planes públicos comparados pagarías .*1\.234,56 más por mes\./
        ],
        [
            'en',
            'annual',
            'Continue without an agreement',
            /With the compared public plans, you would pay .*1,234\.56 more per year\./
        ],
        [
            'pt',
            'monthly',
            'Continuar sem acordo',
            /Com os planos públicos comparados, você pagaria .*1\.234,56 a mais por mês\./
        ]
    ] as const)('says how much more the public plans cost in %s', async (locale, cycle, open, text) => {
        api.continuationPreview.mockResolvedValue({
            ok: true,
            data: {
                ...preview(),
                comparison: { differenceMinor: 123456, currency: 'ARS', cycle }
            }
        });
        show(entry(), locale);
        fireEvent.click(screen.getByRole('button', { name: open }));

        expect(await screen.findByText(text)).toBeVisible();
    });
    it('uses certain dates only when the API says they differ', async () => {
        api.continuationPreview.mockResolvedValue({
            ok: true,
            data: { ...preview(), billingConsequences: ['BILLING_DATES_DIFFER'] }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        await screen.findByText('Tus cobros tienen fechas distintas.');
        expect(screen.queryByText('Los cobros pueden caer en fechas distintas.')).toBeNull();
        expect(screen.queryByText(/Cada servicio tiene/)).toBeNull();
    });
    it('keeps confirmation unavailable during a failed preview and lets the owner return', async () => {
        api.continuationPreview.mockRejectedValue(new Error('network'));
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        await screen.findByRole('alert');
        expect(screen.queryByRole('button', { name: 'Confirmar y seguir sin acuerdo' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Volver a la propuesta' }));
        expect(screen.getByRole('button', { name: 'Seguir sin acuerdo' })).toBeEnabled();
    });
    it('retains the same request identity on a failed continuation retry', async () => {
        api.continueWithout.mockResolvedValue({
            ok: false,
            error: { status: 503, code: 'UNAVAILABLE' }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        const confirm = await screen.findByRole('button', {
            name: 'Confirmar y seguir sin acuerdo'
        });
        fireEvent.click(confirm);
        await screen.findByRole('alert');
        await waitFor(() => expect(confirm).toBeEnabled());
        fireEvent.click(confirm);
        await waitFor(() => expect(api.continueWithout).toHaveBeenCalledTimes(2));
        expect(api.continueWithout.mock.calls[0][0].requestId).toBe(
            api.continueWithout.mock.calls[1][0].requestId
        );
    });
    it('a CLOSING result removes responses and never announces completed exit', async () => {
        api.continueWithout.mockResolvedValue({ ok: true, data: { status: 'CLOSING' } });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        fireEvent.click(
            await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        );
        await screen.findByText(/Estamos cerrando el intento de pago/);
        expect(screen.queryAllByRole('button')).toHaveLength(0);
        expect(api.refresh).not.toHaveBeenCalled();
    });
    it.each([
        { canRespond: false },
        { responseState: 'CLOSING' as const },
        { status: 'WITHDRAWN' as const }
    ])('does not offer responses for %j', (override) => {
        show({ ...entry(), ...override });
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });
    it('supports keyboard dialog opening, focus and escape back to continuation', async () => {
        const user = userEvent.setup({ delay: null });
        show();
        const trigger = screen.getByRole('button', { name: 'Seguir sin acuerdo' });
        trigger.focus();
        await user.keyboard('{Enter}');
        await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' });
        await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(trigger).toHaveFocus();
    });
    it('prevents duplicate actions and exposes loading while the preview is pending', async () => {
        let finish!: (value: unknown) => void;
        api.continuationPreview.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        expect(screen.getByText('Estamos consultando tu acuerdo…')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Seguir sin acuerdo' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Confirmar y seguir sin acuerdo' })).toBeNull();
        await act(async () => finish({ ok: true, data: preview() }));
        expect(
            screen.getByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        ).toBeEnabled();
    });
    it('keeps the adjustment identity on a retry and renews it when the text changes', async () => {
        api.adjustment.mockResolvedValue({ ok: false, error: { status: 503, message: '' } });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Quiero ajustar algo' }));
        const text = screen.getByLabelText('Contanos qué cambiarías');
        const send = () => screen.getByRole('button', { name: 'Enviar pedido' });
        for (const [times, value] of [
            [1, 'Otra fecha'],
            [2, 'Otra fecha'],
            [3, 'Otro precio']
        ] as const) {
            if (times !== 2) fireEvent.change(text, { target: { value } });
            fireEvent.click(send());
            await waitFor(() => expect(api.adjustment).toHaveBeenCalledTimes(times));
            await waitFor(() => expect(send()).toBeEnabled());
        }
        const [first, retry, edited] = api.adjustment.mock.calls.map(([call]) => call.requestId);
        expect(retry).toBe(first);
        expect(edited).not.toBe(first);
        expect(text).toHaveValue('Otro precio');
    });
    it.each([
        ['AGREEMENT_PAYMENT_UNRESOLVED', /Hay un pago del acuerdo en proceso/],
        ['AGREEMENT_PAYER_AUTHORIZING', /Ya autorizaste el pago del acuerdo/],
        ['AGREEMENT_OFFER_EXPIRED', /La propuesta venció/],
        ['AGREEMENT_VERSION_NOT_OFFERED', /Esta propuesta ya no está disponible/],
        ['PREVIOUS_ATTEMPT_IN_PROGRESS', /Estamos procesando tu autorización anterior/],
        ['SOMETHING_NEW', /No pudimos completar la acción/]
    ])('tells the owner what %s means for going on without the agreement', async (reason, copy) => {
        api.continueWithout.mockResolvedValue({
            ok: false,
            error: { status: 409, message: '', reason }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        fireEvent.click(
            await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(copy);
    });
    it('says an adjustment sent with other text has to start over', async () => {
        api.adjustment.mockResolvedValue({
            ok: false,
            error: { status: 409, message: '', reason: 'AGREEMENT_RESPONSE_CONFLICT' }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Quiero ajustar algo' }));
        fireEvent.change(screen.getByLabelText('Contanos qué cambiarías'), {
            target: { value: 'Otra fecha' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Enviar pedido' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/ya se envió con otro texto/);
    });
    it('stops offering answers when the server is already closing the offer', async () => {
        api.continuationPreview.mockResolvedValue({
            ok: false,
            error: { status: 409, message: '', reason: 'AGREEMENT_RESPONSE_CLOSING' }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        await screen.findByText(/Estamos cerrando el intento de pago/);
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });
    it('does not confirm a preview of other terms', async () => {
        api.continuationPreview.mockResolvedValue({
            ok: true,
            data: { ...preview(), versionId: '99999999-9999-4999-8999-999999999999' }
        });
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Seguir sin acuerdo' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/ya no está disponible/);
        expect(screen.queryByRole('button', { name: 'Confirmar y seguir sin acuerdo' })).toBeNull();
    });
    it('sends a lapsed transfer to contact even while other plans block the agreement', () => {
        const value = entry();
        value.version.paymentMethod = 'MANUAL';
        show({
            ...value,
            authorize: null,
            installmentLapsed: true,
            openInstallment: null,
            responseState: 'WAITING_FOR_TITLES'
        });
        expect(screen.queryByRole('button', { name: 'Me interesa' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        expect(screen.getByRole('link', { name: /Contactá/ })).toBeVisible();
    });
    it('shows a stored payment refusal before opening the payment', () => {
        show({
            ...entry(),
            payer: {
                ...agreementPayer('PENDING_AUTHORIZATION'),
                rejectionCause: 'PAYER_EMAIL_NOT_ACCEPTED'
            }
        });
        expect(screen.getByRole('alert')).toHaveTextContent(/Mercado Pago/);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
    it('cannot be closed while the authorization is in flight, and shows its failure', async () => {
        let finish!: (value: unknown) => void;
        api.authorize.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        const back = screen.getByRole('button', { name: 'Volver a la propuesta' });
        await waitFor(() => expect(back).toBeDisabled());
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(screen.getByRole('dialog')).toBeVisible();
        await act(async () =>
            finish({
                ok: false,
                error: { status: 409, message: '', reason: 'AGREEMENT_VERSION_NOT_OFFERED' }
            })
        );
        expect(screen.getByRole('alert')).toHaveTextContent(/ya no está disponible/);
        expect(back).toBeEnabled();
    });
    it('says once on the card that the offer is closing, with nothing to answer', () => {
        render(
            <AgreedPlanCard
                initialEntries={[{ ...entry(), responseState: 'CLOSING' }]}
                locale="es"
                accountEmail="owner@example.test"
            />
        );
        expect(
            screen.getAllByText(/Cuando termine vas a poder continuar desde Mi cuenta/)
        ).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
    });
    it('shows staff how the customer pays by transfer, without any answer to press', () => {
        const value = entry();
        value.version.paymentMethod = 'MANUAL';
        render(
            <AgreedPlanCard
                initialEntries={[
                    {
                        ...value,
                        authorize: null,
                        canRespond: false,
                        openInstallment,
                        howToPay: 'Transfer reference 543'
                    }
                ]}
                locale="es"
                accountEmail="owner@example.test"
                readOnly
            />
        );
        expect(screen.getByText('Transfer reference 543')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Aceptar propuesta' })).toBeNull();
    });
});
