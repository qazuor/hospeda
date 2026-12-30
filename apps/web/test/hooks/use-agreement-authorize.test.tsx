import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgreementAuthorize } from '../../src/hooks/use-agreement-authorize';

const failure = (status: number, reason: string, extra = {}) => ({
    ok: false as const,
    error: { status, reason, message: '', ...extra }
});
const success = {
    ok: true as const,
    data: { checkoutUrl: 'https://www.mercadopago.com.ar/checkout', reused: false }
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useAgreementAuthorize', () => {
    it.each([
        ['account', 404, 'billing.agreements.errors.AGREEMENT_NOT_LIVE'],
        ['account', 410, 'billing.agreements.errors.AGREEMENT_NOT_LIVE'],
        ['link', 404, 'billing.agreements.link.noLongerValid'],
        ['link', 410, 'billing.agreements.link.noLongerValid']
    ] as const)('uses the %s context for %s', async (surface, status, messageKey) => {
        const { result } = renderHook(() =>
            useAgreementAuthorize({
                surface,
                authorize: async () => failure(status, '')
            })
        );
        await act(() => result.current.submit());
        expect(result.current.error).toMatchObject({ messageKey, retryable: false });
    });
    it('caps an overflowing Retry-After at one hour before scheduling the timer', async () => {
        const authorize = vi
            .fn()
            .mockResolvedValue(failure(429, 'RATE_LIMIT_EXCEEDED', { retryAfter: '2147484' }));
        const { result } = renderHook(() => useAgreementAuthorize({ authorize, surface: 'link' }));
        await act(() => result.current.submit());
        await act(() => vi.advanceTimersByTimeAsync(3_599_999));
        expect(result.current.disabled).toBe(true);
        await act(() => result.current.submit());
        expect(authorize).toHaveBeenCalledTimes(1);
        await act(() => vi.advanceTimersByTimeAsync(1));
        expect(result.current.disabled).toBe(false);
        await act(() => result.current.submit());
        expect(authorize).toHaveBeenCalledTimes(2);
    });
    it('releases the redirect lock after a persisted pageshow so authorization can resume', async () => {
        const authorize = vi.fn().mockResolvedValue(success);
        const redirect = vi.fn();
        const { result } = renderHook(() =>
            useAgreementAuthorize({ authorize, redirect, surface: 'account' })
        );
        await act(() => result.current.submit());
        expect(result.current.status).toBe('redirecting');
        expect(result.current.disabled).toBe(true);

        act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
        await act(() => result.current.submit());
        expect(result.current.status).toBe('redirecting');
        expect(authorize).toHaveBeenCalledTimes(1);

        act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        expect(result.current.status).toBe('idle');
        expect(result.current.disabled).toBe(false);
        await act(() => result.current.submit());
        expect(authorize).toHaveBeenCalledTimes(2);
        expect(redirect).toHaveBeenCalledTimes(2);
    });

    it('removes its pageshow listener on unmount', () => {
        const add = vi.spyOn(window, 'addEventListener');
        const remove = vi.spyOn(window, 'removeEventListener');
        const { unmount } = renderHook(() =>
            useAgreementAuthorize({ authorize: async () => success, surface: 'account' })
        );
        const listener = add.mock.calls.find(([name]) => name === 'pageshow')?.[1];
        expect(listener).toBeTypeOf('function');
        unmount();
        expect(remove).toHaveBeenCalledWith('pageshow', listener);
        add.mockRestore();
        remove.mockRestore();
    });

    it('captures the original call for its retry and ignores clicks during the wait', async () => {
        const original = vi.fn().mockResolvedValue(failure(409, 'PREVIOUS_ATTEMPT_IN_PROGRESS'));
        const replacement = vi.fn().mockResolvedValue(success);
        const { result, rerender } = renderHook(
            ({ authorize }) => useAgreementAuthorize({ authorize, surface: 'account' }),
            { initialProps: { authorize: original } }
        );
        await act(() => result.current.submit());
        rerender({ authorize: replacement });
        await act(() => result.current.submit());
        await act(() => vi.advanceTimersByTimeAsync(2000));
        expect(original).toHaveBeenCalledTimes(2);
        expect(replacement).not.toHaveBeenCalled();
    });

    it('shows a retryable checkout error after a thrown transport failure', async () => {
        const authorize = vi.fn().mockRejectedValue(new Error('transport unavailable'));
        const { result } = renderHook(() =>
            useAgreementAuthorize({ authorize, surface: 'account' })
        );
        await act(() => result.current.submit());
        expect(result.current.status).toBe('error');
        expect(result.current.error?.messageKey).toBe('billing.checkout.signup.rejection.generic');
        expect(result.current.disabled).toBe(false);
        await act(() => result.current.submit());
        expect(authorize).toHaveBeenCalledTimes(2);
    });
    it.each([
        'PREVIOUS_ATTEMPT_IN_PROGRESS',
        'PREVIOUS_ATTEMPT_CLOSING'
    ])('AC-3.3: retries %s exactly once after two seconds and permits explicit retry', async (reason) => {
        const authorize = vi.fn().mockResolvedValue(failure(409, reason));
        const { result } = renderHook(() =>
            useAgreementAuthorize({ authorize, surface: 'account' })
        );
        await act(() => result.current.submit());
        await act(() => vi.advanceTimersByTimeAsync(1999));
        expect(authorize).toHaveBeenCalledTimes(1);
        await act(() => vi.advanceTimersByTimeAsync(1));
        expect(authorize).toHaveBeenCalledTimes(2);
        expect(result.current.status).toBe('processing');
        expect(result.current.error?.messageKey).toBe(`billing.agreements.errors.${reason}`);
        await act(() => vi.advanceTimersByTimeAsync(10000));
        expect(authorize).toHaveBeenCalledTimes(2);
        await act(() => result.current.submit());
        expect(authorize).toHaveBeenCalledTimes(3);
    });
    it('ignores double clicks while in flight and redirects once on success', async () => {
        let finish = (_value: typeof success) => {};
        const authorize = vi.fn(
            () =>
                new Promise<typeof success>((resolve) => {
                    finish = resolve;
                })
        );
        const redirect = vi.fn();
        const { result } = renderHook(() =>
            useAgreementAuthorize({ authorize, redirect, surface: 'account' })
        );
        act(() => {
            void result.current.submit();
            void result.current.submit();
        });
        expect(result.current.disabled).toBe(true);
        expect(authorize).toHaveBeenCalledTimes(1);
        await act(async () => finish(success));
        expect(redirect).toHaveBeenCalledExactlyOnceWith(success.data.checkoutUrl);
    });
    it('AC-4.13: disables manual retry until Retry-After elapses', async () => {
        const authorize = vi
            .fn()
            .mockResolvedValue(failure(429, 'RATE_LIMIT_EXCEEDED', { retryAfter: '3' }));
        const { result } = renderHook(() => useAgreementAuthorize({ authorize, surface: 'link' }));
        await act(() => result.current.submit());
        expect(result.current.status).toBe('processing');
        expect(result.current.disabled).toBe(true);
        act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        expect(result.current.status).toBe('processing');
        expect(result.current.disabled).toBe(true);
        await act(() => result.current.submit());
        await act(() => vi.advanceTimersByTimeAsync(2999));
        expect(result.current.disabled).toBe(true);
        await act(() => vi.advanceTimersByTimeAsync(1));
        expect(result.current.disabled).toBe(false);
        expect(authorize).toHaveBeenCalledTimes(1);
    });
    it.each([
        'PAYER_EMAIL_NOT_ACCEPTED',
        'PAYER_SITE_MISMATCH'
    ])('AC-3.19: keeps email visible and focuses it for %s', async (cause) => {
        const authorize = vi
            .fn()
            .mockResolvedValue(failure(422, 'PROVIDER_REJECTED', { details: { cause } }));
        function Form() {
            const auth = useAgreementAuthorize({ authorize, surface: 'account' });
            return (
                <>
                    <button
                        type="button"
                        onClick={() => void auth.submit()}
                    >
                        Submit
                    </button>
                    {auth.showEmail && (
                        <input
                            aria-label="Email"
                            ref={auth.emailInputRef}
                        />
                    )}
                </>
            );
        }
        render(<Form />);
        await act(async () => fireEvent.click(screen.getByRole('button')));
        expect(document.activeElement).toBe(screen.getByRole('textbox'));
    });
    it('requests an empty email field on PAYER_EMAIL_REQUIRED', async () => {
        const { result } = renderHook(() =>
            useAgreementAuthorize({
                authorize: async () => failure(422, 'PAYER_EMAIL_REQUIRED'),
                surface: 'account'
            })
        );
        await act(() => result.current.submit());
        expect(result.current.showEmail).toBe(true);
        expect(result.current.clearEmail).toBe(true);
    });
    it('cancels a scheduled retry on unmount', async () => {
        const authorize = vi.fn().mockResolvedValue(failure(409, 'PREVIOUS_ATTEMPT_IN_PROGRESS'));
        const { result, unmount } = renderHook(() =>
            useAgreementAuthorize({ authorize, surface: 'account' })
        );
        await act(() => result.current.submit());
        unmount();
        await act(() => vi.advanceTimersByTimeAsync(2000));
        expect(authorize).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('does not redirect when an in-flight response arrives after unmount', async () => {
        let finish = (_value: typeof success) => {};
        const authorize = () =>
            new Promise<typeof success>((resolve) => {
                finish = resolve;
            });
        const redirect = vi.fn();
        const { result, unmount } = renderHook(() =>
            useAgreementAuthorize({ authorize, redirect, surface: 'account' })
        );
        act(() => {
            void result.current.submit();
        });
        unmount();
        await act(async () => finish(success));
        expect(redirect).not.toHaveBeenCalled();
    });
});
