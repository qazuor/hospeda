import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementAuthorizeForm } from '../../../../src/components/account/agreements/AgreementAuthorizeForm.client';
import { agreementEntry, agreementPayer } from '../../../lib/billing/agreed-plan-fixture';

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), rememberedEmail: null as string | null }));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({
    agreementsApi: { authorize: mocks.authorize }
}));
vi.mock('@/lib/billing/use-remembered-payer-email', () => ({
    useRememberedPayerEmail: () => ({ rememberedEmail: mocks.rememberedEmail })
}));
const input = () => screen.getByTestId('signup-checkout-payer-email') as HTMLInputElement;
/**
 * The hook focuses the field in a passive effect, which may run after the refusal text is
 * already in the DOM. Waiting for the text alone races it on a loaded machine.
 */
const expectEmailFocused = () => waitFor(() => expect(document.activeElement).toBe(input()));
const pendingEntry = () =>
    agreementEntry({
        payer: {
            ...agreementPayer('PENDING_AUTHORIZATION'),
            checkoutPending: true,
            declaredPayerEmailMasked: 'p***@mail.test'
        }
    });
function mount(entry = agreementEntry()) {
    const redirect = vi.fn();
    render(
        <AgreementAuthorizeForm
            entry={entry}
            locale="es"
            accountEmail="account@mail.test"
            onAuthorized={redirect}
        />
    );
    return redirect;
}
beforeEach(() => {
    mocks.rememberedEmail = null;
    mocks.authorize
        .mockReset()
        .mockResolvedValue({ ok: true, data: { checkoutUrl: 'https://pay.test' } });
});
describe('AgreementAuthorizeForm', () => {
    it.each([
        false,
        true
    ])('V5 blocked offers show only disabled authorization (pending=%s)', (pending) => {
        const entry = pending ? pendingEntry() : agreementEntry();
        entry.authorize = { allowed: false, reason: 'AGREEMENT_PREVIOUS_NOT_ENDED' };
        mount(entry);
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.queryByText('p***@mail.test')).toBeNull();
        expect(screen.queryByRole('button', { name: /Usar otro email/ })).toBeNull();
        const button = screen.getByRole('button', { name: 'Autorizar' }) as HTMLButtonElement;
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(button.disabled).toBe(true);
        fireEvent.click(button);
        expect(mocks.authorize).not.toHaveBeenCalled();
    });
    it('AC-3.18 prefills the account email, then the remembered email without overwriting edits', () => {
        const props = {
            entry: agreementEntry(),
            locale: 'es' as const,
            accountEmail: 'account@mail.test'
        };
        const view = render(<AgreementAuthorizeForm {...props} />);
        expect(input().value).toBe('account@mail.test');
        expect(input().required).toBe(true);
        mocks.rememberedEmail = 'remembered@mail.test';
        view.rerender(<AgreementAuthorizeForm {...props} />);
        expect(input().value).toBe('remembered@mail.test');
        fireEvent.change(input(), { target: { value: 'edited@mail.test' } });
        mocks.rememberedEmail = 'late@mail.test';
        view.rerender(<AgreementAuthorizeForm {...props} />);
        expect(input().value).toBe('edited@mail.test');
    });
    it.each(['', 'broken'])('AC-3.18 refuses invalid email %s without sending', (value) => {
        mount();
        fireEvent.change(input(), { target: { value } });
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        expect(input().getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(input());
        expect(mocks.authorize).not.toHaveBeenCalled();
    });
    it('M1 keeps an untouched field eligible for the remembered email after blur', () => {
        const props = {
            entry: agreementEntry(),
            locale: 'es' as const,
            accountEmail: 'account@mail.test'
        };
        const view = render(<AgreementAuthorizeForm {...props} />);
        fireEvent.blur(input());
        mocks.rememberedEmail = 'remembered@mail.test';
        view.rerender(<AgreementAuthorizeForm {...props} />);
        expect(input().value).toBe('remembered@mail.test');
    });
    it('M1 pins the submitted email through a late remembered read and provider rejection', async () => {
        let finish = (_value: unknown) => {};
        mocks.authorize.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const props = {
            entry: agreementEntry(),
            locale: 'es' as const,
            accountEmail: 'account@mail.test'
        };
        const view = render(<AgreementAuthorizeForm {...props} />);
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        expect(mocks.authorize).toHaveBeenCalledWith(
            expect.objectContaining({ payerEmail: 'account@mail.test' })
        );
        mocks.rememberedEmail = 'late@mail.test';
        view.rerender(<AgreementAuthorizeForm {...props} />);
        expect(input().value).toBe('account@mail.test');
        finish({
            ok: false,
            error: {
                status: 422,
                reason: 'PROVIDER_REJECTED',
                details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
            }
        });
        await screen.findByText(/Mercado Pago no aceptó ese email/);
        expect(input().value).toBe('account@mail.test');
        await expectEmailFocused();
    });
    it('AC-3.1/3.18 authorizes the own version with a trimmed plus email', async () => {
        const redirect = mount();
        fireEvent.change(input(), { target: { value: ' plus+alias@mail.test ' } });
        expect(screen.getByTestId('signup-checkout-payer-email-plus-warning')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() => expect(redirect).toHaveBeenCalledWith('https://pay.test'));
        expect(mocks.authorize).toHaveBeenCalledWith({
            agreementId: agreementEntry().agreementId,
            versionId: agreementEntry().version.versionId,
            payerEmail: 'plus+alias@mail.test'
        });
        expect(input().value).toBe('plus+alias@mail.test');
    });
    it('AC-3.18 continues a pending checkout without email and displays only the masked address', async () => {
        mocks.rememberedEmail = 'remembered@mail.test';
        mount(pendingEntry());
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.getByText('p***@mail.test')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Continuar en Mercado Pago' }));
        await waitFor(() => expect(mocks.authorize).toHaveBeenCalled());
        expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty('payerEmail');
    });
    it('AC-3.18 reveals another email EMPTY and focused, despite remembered email', () => {
        mocks.rememberedEmail = 'remembered@mail.test';
        mount(pendingEntry());
        fireEvent.click(screen.getByRole('button', { name: 'Usar otro email de Mercado Pago' }));
        expect(input().value).toBe('');
        expect(document.activeElement).toBe(input());
    });
    it('AC-3.18 reveals an empty field after PAYER_EMAIL_REQUIRED', async () => {
        mocks.authorize.mockResolvedValue({
            ok: false,
            error: { status: 422, reason: 'PAYER_EMAIL_REQUIRED' }
        });
        mount(pendingEntry());
        fireEvent.click(screen.getByRole('button', { name: 'Continuar en Mercado Pago' }));
        await waitFor(() => expect(input().value).toBe(''));
        await expectEmailFocused();
        expect(screen.queryByRole('button', { name: 'Continuar en Mercado Pago' })).toBeNull();
    });
    it('AC-3.19 restores a persisted refusal but a newer error takes precedence', async () => {
        mocks.authorize.mockResolvedValue({
            ok: false,
            error: { status: 503, reason: 'PROVIDER_UNAVAILABLE' }
        });
        mount(
            agreementEntry({
                payer: {
                    ...agreementPayer('PENDING_AUTHORIZATION'),
                    rejectionCause: 'PAYER_SITE_MISMATCH'
                }
            })
        );
        expect(screen.getByText(/otro país/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() =>
            expect(screen.getByText(/proveedor de pagos no respondió/)).toBeTruthy()
        );
        expect(screen.queryByText(/otro país/)).toBeNull();
    });
    it('AC-3.19 focuses a newly refused email and permits a corrected retry', async () => {
        mocks.authorize.mockResolvedValueOnce({
            ok: false,
            error: {
                status: 422,
                reason: 'PROVIDER_REJECTED',
                details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
            }
        });
        mount();
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() =>
            expect(screen.getByText(/Mercado Pago no aceptó ese email/)).toBeTruthy()
        );
        await expectEmailFocused();
        fireEvent.change(input(), { target: { value: 'corrected@mail.test' } });
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() => expect(mocks.authorize).toHaveBeenCalledTimes(2));
    });
    it('AC-3.19 restores CREATION_FAILED after reload and replaces it with a newer error', async () => {
        mocks.authorize.mockResolvedValue({
            ok: false,
            error: { status: 503, reason: 'PROVIDER_UNAVAILABLE' }
        });
        mount(
            agreementEntry({
                payer: {
                    ...agreementPayer('PENDING_AUTHORIZATION'),
                    rejectionCause: 'CREATION_FAILED'
                }
            })
        );
        expect(screen.getByRole('alert').textContent).toContain(
            'Mercado Pago no pudo crear el pago'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await screen.findByText(/proveedor de pagos no respondió/);
        expect(screen.queryByText(/Mercado Pago no pudo crear el pago/)).toBeNull();
    });
    it.each([
        'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
    ] as const)('AC-3.7 disables authorization for %s', (reason) => {
        mount(agreementEntry({ authorize: { allowed: false, reason } }));
        expect(
            (screen.getByRole('button', { name: 'Autorizar' }) as HTMLButtonElement).disabled
        ).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        expect(mocks.authorize).not.toHaveBeenCalled();
    });
});
