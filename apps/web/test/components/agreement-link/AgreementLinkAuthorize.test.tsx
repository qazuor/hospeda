// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementLinkAuthorize } from '@/components/agreement-link/AgreementLinkAuthorize.client';
import { AgreementLinkPage } from '@/components/agreement-link/AgreementLinkPage.client';
import { agreementLinksApi } from '@/lib/api/endpoints-public-agreement-links';
import { createT } from '@/lib/i18n';

vi.mock('@/lib/api/endpoints-public-agreement-links', () => ({
    agreementLinksApi: { authorize: vi.fn(), resolve: vi.fn() }
}));
vi.mock('@/lib/billing/use-remembered-payer-email', () => ({
    useRememberedPayerEmail: () => {
        throw new Error('Public links must not read payer memory');
    }
}));
const authorize = vi.mocked(agreementLinksApi.authorize);
const t = createT('es');
const token = 'a'.repeat(43);
const input = () => screen.getByRole('textbox') as HTMLInputElement;
const press = (pending = false) =>
    fireEvent.click(
        screen.getByRole('button', {
            name: t(`billing.agreements.checkout.${pending ? 'continue' : 'authorize'}`)
        })
    );
function mount(pending = false) {
    const redirect = vi.fn();
    const onGone = vi.fn();
    render(
        <AgreementLinkAuthorize
            pending={pending}
            locale="es"
            readToken={() => token}
            onGone={onGone}
            onAuthorized={redirect}
        />
    );
    return { redirect, onGone };
}
beforeEach(() => {
    vi.clearAllMocks();
    authorize.mockResolvedValue({ ok: true, data: { checkoutUrl: 'https://pay.test' } });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('AgreementLinkAuthorize', () => {
    it('AC-4.18 starts empty and required, without remembering an account email', () => {
        mount();
        expect(input().value).toBe('');
        expect(input().required).toBe(true);
        expect(document.body.innerHTML).not.toContain(token);
    });
    it.each(['', 'broken'])('AC-4.18 rejects %s locally', (value) => {
        mount();
        fireEvent.change(input(), { target: { value } });
        press();
        expect(screen.getByRole('alert').textContent).toBe(
            t('billing.checkout.signup.payerEmail.invalid')
        );
        expect(document.activeElement).toBe(input());
        expect(authorize).not.toHaveBeenCalled();
    });
    it('AC-4.18 trims the email and permits plus addresses with the checkout warning', async () => {
        const { redirect } = mount();
        fireEvent.change(input(), { target: { value: ' juan+alias@mail.com ' } });
        expect(screen.getByTestId('signup-checkout-payer-email-plus-warning')).toBeTruthy();
        press();
        await waitFor(() => expect(redirect).toHaveBeenCalledWith('https://pay.test'));
        expect(authorize).toHaveBeenCalledWith({ token, payerEmail: 'juan+alias@mail.com' });
    });
    it('AC-4.5 continues the pending checkout without any email', async () => {
        const { redirect } = mount(true);
        expect(screen.queryByRole('textbox')).toBeNull();
        press(true);
        await waitFor(() => expect(redirect).toHaveBeenCalled());
        expect(authorize).toHaveBeenCalledWith({ token });
    });
    it('AC-4.18 reveals an empty focused field and submits the replacement email', async () => {
        mount(true);
        fireEvent.click(
            screen.getByRole('button', { name: t('billing.agreements.checkout.useAnotherEmail') })
        );
        expect(input().value).toBe('');
        expect(document.activeElement).toBe(input());
        fireEvent.change(input(), { target: { value: 'other@mail.com' } });
        press(true);
        await waitFor(() =>
            expect(authorize).toHaveBeenCalledWith({ token, payerEmail: 'other@mail.com' })
        );
    });
    it('AC-4.18 keeps Continue and reveals an empty field after PAYER_EMAIL_REQUIRED', async () => {
        authorize.mockResolvedValueOnce({
            ok: false,
            error: { status: 422, message: '', reason: 'PAYER_EMAIL_REQUIRED' }
        });
        mount(true);
        press(true);
        await waitFor(() => expect(input().value).toBe(''));
        expect(
            screen.getByRole('button', { name: t('billing.agreements.checkout.continue') })
        ).toBeTruthy();
        await waitFor(() => expect(document.activeElement).toBe(input()));
        fireEvent.change(input(), { target: { value: 'corrected@mail.com' } });
        press(true);
        await waitFor(() =>
            expect(authorize).toHaveBeenLastCalledWith({ token, payerEmail: 'corrected@mail.com' })
        );
    });
    it.each([
        ['AGREEMENT_NOT_AVAILABLE', 'blocked'],
        ['NEW_PAID_SIGNUPS_FROZEN', 'blocked'],
        ['COMMITMENT_TAKEN', 'errors']
    ])('AC-4.12 removes controls and uses specific copy for %s', async (reason, group) => {
        authorize.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'private', reason }
        });
        mount(true);
        press(true);
        expect((await screen.findByRole('status')).textContent).toBe(
            t(`billing.agreements.${group}.${reason}`)
        );
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });
    it.each([404, 410])('AC-4.12 erases all terms after authorize returns %s', async (status) => {
        vi.mocked(agreementLinksApi.resolve).mockResolvedValue({
            ok: true,
            data: {
                state: 'CHECKOUT_PENDING',
                customerTradeName: 'Private terms',
                lines: [],
                items: [],
                amountMinor: 100000,
                currency: 'ARS',
                cycle: 'monthly',
                linkExpiresAt: new Date(Date.now() + 86400000).toISOString()
            }
        });
        authorize.mockResolvedValue({ ok: false, error: { status, message: '' } });
        window.history.replaceState(null, '', `/es/acuerdo/#t=${token}`);
        render(<AgreementLinkPage locale="es" />);
        await screen.findByText('Private terms');
        press(true);
        await screen.findByText(t('billing.agreements.link.noLongerValid'));
        expect(screen.queryByText('Private terms')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
    });
    it('AC-4.12 reports a dead link before drawing its notice next to the terms', async () => {
        authorize.mockResolvedValue({ ok: false, error: { status: 410, message: '' } });
        const { onGone } = mount(true);
        const notice = () => screen.queryByText(t('billing.agreements.link.noLongerValid'));
        let drawnBefore: boolean | null = null;
        onGone.mockImplementation(() => {
            drawnBefore = notice() !== null;
        });
        press(true);
        await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
        expect(drawnBefore).toBe(false);
    });
    it.each([
        ['3', 3000],
        [undefined, 60000]
    ])('AC-4.13 waits for Retry-After %s', async (retryAfter, delay) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        authorize.mockResolvedValueOnce({
            ok: false,
            error: { status: 429, message: '', retryAfter }
        });
        mount(true);
        press(true);
        const retry = (await screen.findByRole('button', {
            name: t('billing.agreements.processing.retry')
        })) as HTMLButtonElement;
        expect(screen.getByRole('alert').textContent).toBe(
            t('billing.agreements.processing.title')
        );
        expect(retry.disabled).toBe(true);
        fireEvent.click(retry);
        expect(authorize).toHaveBeenCalledTimes(1);
        await act(() => vi.advanceTimersByTimeAsync(delay));
        expect(retry.disabled).toBe(false);
        fireEvent.click(retry);
        await waitFor(() => expect(authorize).toHaveBeenCalledTimes(2));
    });
    it.each([
        'PAYER_EMAIL_NOT_ACCEPTED',
        'PAYER_SITE_MISMATCH'
    ])('AC-3.19 focuses %s and permits correction', async (cause) => {
        authorize.mockResolvedValueOnce({
            ok: false,
            error: { status: 422, message: '', reason: 'PROVIDER_REJECTED', details: { cause } }
        });
        mount();
        fireEvent.change(input(), { target: { value: 'payer@mail.com' } });
        press();
        await screen.findByTestId('signup-checkout-payer-email-refused');
        await waitFor(() => expect(document.activeElement).toBe(input()));
        fireEvent.change(input(), { target: { value: 'corrected@mail.com' } });
        press();
        await waitFor(() =>
            expect(authorize).toHaveBeenLastCalledWith({ token, payerEmail: 'corrected@mail.com' })
        );
    });
    it.each([
        [422, 'PROVIDER_REJECTED', 'CREATION_FAILED', 'providerRejected'],
        [503, 'PROVIDER_BUSY', undefined, 'providerBusy'],
        [503, 'PROVIDER_UNAVAILABLE', undefined, 'providerUnavailable'],
        [502, 'CREATION_NOT_APPLIED', undefined, 'creationNotApplied']
    ])('AC-3.19 offers retry for %s %s', async (status, reason, cause) => {
        authorize.mockResolvedValueOnce({
            ok: false,
            error: {
                status: Number(status),
                message: '',
                reason: String(reason),
                details: { cause }
            }
        });
        mount(true);
        press(true);
        await screen.findByRole('alert');
        const button = screen.getByRole('button', {
            name: t('billing.agreements.checkout.continue')
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(false);
        fireEvent.click(button);
        await waitFor(() => expect(authorize).toHaveBeenCalledTimes(2));
    });
});
