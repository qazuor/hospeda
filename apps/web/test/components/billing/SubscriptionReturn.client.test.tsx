/** HOS-1979: render behaviour of the Mercado Pago return island. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/components/billing/SubscriptionReturn.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../src/lib/i18n', () => ({
    createTranslations: () => ({ t: (key: string) => key })
}));

const readMock = vi.fn();
const startMock = vi.fn();
vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: {
        read: (...args: unknown[]) => readMock(...args),
        start: (...args: unknown[]) => startMock(...args)
    }
}));

import { SubscriptionReturn } from '../../../src/components/billing/SubscriptionReturn.client';
import {
    RETURN_POLL_INTERVAL_MS,
    RETURN_POLL_MAX_ATTEMPTS,
    RETURN_POLL_TIMEOUT_MS,
    returnPollDelayMs
} from '../../../src/lib/billing/subscription-return';

const SUB = '123e4567-e89b-42d3-a456-426614174000';
const OPTION = '223e4567-e89b-42d3-a456-426614174000';

const baseProps = {
    locale: 'es' as const,
    subscriptionId: SUB,
    billingOptionId: OPTION,
    accountEmail: 'account@example.test',
    declaredPayerEmail: null as string | null,
    controlsSections: true
};

beforeEach(() => {
    vi.useFakeTimers();
    readMock.mockReset();
    startMock.mockReset();
    const sections = document.createElement('div');
    sections.dataset.subscriptionSections = '';
    document.body.append(sections);
});
afterEach(() => {
    cleanup();
    document.querySelector('[data-subscription-sections]')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('SubscriptionReturn polling', () => {
    it('hides subscription sections while processing and keeps them hidden when refresh fires', async () => {
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        const hiddenWhenReloading: boolean[] = [];
        const reload = vi.fn(() => {
            hiddenWhenReloading.push(sections?.hidden ?? false);
        });
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={reload}
            />
        );

        expect(sections?.hidden).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        expect(reload).toHaveBeenCalledTimes(1);
        expect(hiddenWhenReloading).toEqual([true]);
        expect(sections?.hidden).toBe(true);
    });

    it('shows sections for terminal and unknown views, and confirmed without refresh', () => {
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        const reload = vi.fn();
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
                refreshPage={reload}
            />
        );
        expect(sections?.hidden).toBe(false);

        cleanup();
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus={null}
                refreshPage={reload}
            />
        );
        expect(sections?.hidden).toBe(false);

        cleanup();
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                cardConfirmed
                refreshPage={reload}
            />
        );
        expect(sections?.hidden).toBe(false);
    });

    it('clears hidden sections on unmount', () => {
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        const { unmount } = render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );
        expect(sections?.hidden).toBe(true);
        unmount();
        expect(sections?.hidden).toBe(false);
    });

    it('refreshes the page exactly once when polling confirms a pending subscription', async () => {
        const reload = vi.fn();
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={reload}
            />
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does not refresh again on the load that already is the refresh (refreshed=1)', async () => {
        const reload = vi.fn();
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                alreadyRefreshed
                refreshPage={reload}
            />
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).not.toHaveBeenCalled();
    });

    it('HOS-2767 AC-2: refreshes even when browser storage is unavailable', async () => {
        const reload = vi.fn();
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={reload}
            />
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does not refresh when the server-rendered card already shows it confirmed', () => {
        const reload = vi.fn();
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                cardConfirmed
                refreshPage={reload}
            />
        );

        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).not.toHaveBeenCalled();
    });

    it('HOS-2767 AC-2: refreshes once when it starts confirmed but the card snapshot is stale', () => {
        // Arrange: the notice landed between the SSR card read and the return-status read
        const reload = vi.fn();

        // Act
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                cardConfirmed={false}
                refreshPage={reload}
            />
        );

        // Assert
        expect(reload).toHaveBeenCalledTimes(1);
        expect(document.querySelector<HTMLElement>('[data-subscription-sections]')?.hidden).toBe(
            true
        );
    });

    it('AC-2 review: on the marked load a stale card stays hidden and a refresh button shows', () => {
        // Arrange: the one reload already happened, and the list snapshot is still pending
        const reload = vi.fn();
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');

        // Act
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                cardConfirmed={false}
                alreadyRefreshed
                refreshPage={reload}
            />
        );

        // Assert: no second reload, no stale actions under the confirmed banner
        expect(reload).not.toHaveBeenCalled();
        expect(sections?.hidden).toBe(true);
        expect(screen.getByTestId('subscription-return-refresh')).toBeTruthy();
    });

    it('AC-2 review: a check that confirms on the marked load keeps the stale card hidden', async () => {
        // Arrange
        const reload = vi.fn();
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                alreadyRefreshed
                refreshPage={reload}
            />
        );

        // Act
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        // Assert
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).not.toHaveBeenCalled();
        expect(sections?.hidden).toBe(true);
        expect(screen.getByTestId('subscription-return-refresh')).toBeTruthy();
    });

    it('AC-2 review: a matching card shows the sections and no refresh button', () => {
        // Act
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                cardConfirmed
                alreadyRefreshed
            />
        );

        // Assert
        expect(document.querySelector<HTMLElement>('[data-subscription-sections]')?.hidden).toBe(
            false
        );
        expect(screen.queryByTestId('subscription-return-refresh')).toBeNull();
    });

    it('does not refresh when the return remains pending or is rejected', async () => {
        const reload = vi.fn();
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={reload}
            />
        );

        for (let poll = 0; poll < RETURN_POLL_MAX_ATTEMPTS; poll += 1) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(returnPollDelayMs({ attempt: poll }));
            });
        }
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
        expect(reload).not.toHaveBeenCalled();

        cleanup();
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
                refreshPage={reload}
            />
        );
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('rejected');
        expect(reload).not.toHaveBeenCalled();
    });

    it('re-reads the status while pending and stops once confirmed', async () => {
        const refreshPage = vi.fn();
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={refreshPage}
            />
        );
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('processing');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        expect(readMock).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS * 3);
        });
        expect(readMock).toHaveBeenCalledTimes(1);
    });

    it('clears the pending timer on unmount so no read fires afterwards', async () => {
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        const { unmount } = render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );

        unmount();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS * 5);
        });

        expect(readMock).not.toHaveBeenCalled();
    });
});

describe('HOS-2767: the payment check outlasts the provider notice', () => {
    /** Advance one scheduled poll at a time, so each read resolves before the next delay. */
    async function advancePolls(count: number, from = 0): Promise<void> {
        for (let poll = from; poll < from + count; poll += 1) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(returnPollDelayMs({ attempt: poll }));
            });
        }
    }

    it('keeps checking past 30 seconds and confirms a notice that lands at 35 (AC-2)', async () => {
        // Arrange: prod measured the notice at 15-35 s; ten reads at 3 s cover only 30.
        const refreshPage = vi.fn();
        let reads = 0;
        readMock.mockImplementation(async () => {
            reads += 1;
            return {
                ok: true,
                data: { status: reads <= 10 ? 'PENDING_AUTHORIZATION' : 'ACTIVE' }
            };
        });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
                refreshPage={refreshPage}
            />
        );

        // Act
        await advancePolls(11);

        // Assert
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(refreshPage).toHaveBeenCalledOnce();
    });

    it('keeps the sections hidden for the whole check and warns once it times out (AC-1, AC-3)', async () => {
        // Arrange
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );

        // Act + Assert: hidden on every poll before the limit
        for (let poll = 0; poll < RETURN_POLL_MAX_ATTEMPTS - 1; poll += 1) {
            await advancePolls(1, poll);
            expect(sections?.hidden).toBe(true);
            expect(screen.getByTestId('subscription-return').dataset.view).toBe('processing');
        }
        expect(screen.queryByTestId('subscription-return-dont-cancel')).toBeNull();
        await advancePolls(1, RETURN_POLL_MAX_ATTEMPTS - 1);

        // Assert: the actions come back, with the warning next to them
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
        expect(sections?.hidden).toBe(false);
        expect(screen.getByTestId('subscription-return-dont-cancel').textContent).toBe(
            'billing.checkout.return.stillProcessing.dontCancel'
        );
    });

    it('spaces the reads out and stops at a bounded limit of a couple of minutes', () => {
        // Arrange
        const delays = Array.from({ length: RETURN_POLL_MAX_ATTEMPTS }, (_, attempt) =>
            returnPollDelayMs({ attempt })
        );

        // Assert: starts at the old cadence, never shrinks, adds up to the declared limit
        expect(delays[0]).toBe(RETURN_POLL_INTERVAL_MS);
        for (let i = 1; i < delays.length; i += 1) {
            expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1] ?? 0);
        }
        expect(delays.at(-1)).toBeGreaterThan(RETURN_POLL_INTERVAL_MS);
        expect(delays.reduce((sum, delay) => sum + delay, 0)).toBe(RETURN_POLL_TIMEOUT_MS);
        expect(RETURN_POLL_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
        expect(RETURN_POLL_TIMEOUT_MS).toBeLessThanOrEqual(5 * 60_000);
    });
});

describe('HOS-2767 review: one owner, a wall-clock deadline, paused while hidden', () => {
    it('AC-1: a declined-signup notice hydrating later never un-hides the sections during the check', async () => {
        // Arrange: the returning attempt (owner) and a declined notice, as the page composes them
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        sections?.setAttribute('hidden', '');
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );

        // Act: the declined banner hydrates after, and later goes away
        const declined = render(
            <SubscriptionReturn
                {...baseProps}
                subscriptionId="323e4567-e89b-42d3-a456-426614174000"
                initialStatus="CHARGE_DECLINED"
                controlsSections={false}
            />
        );
        expect(sections?.hidden).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });
        declined.unmount();

        // Assert
        expect(sections?.hidden).toBe(true);
    });

    it('AC-3: times out on the wall clock even when a read hangs past the deadline', async () => {
        // Arrange: the first read never answers
        readMock.mockImplementation(() => new Promise(() => undefined));
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );

        // Act
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_TIMEOUT_MS);
        });

        // Assert
        expect(readMock).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
        expect(screen.getByTestId('subscription-return-dont-cancel')).toBeTruthy();
    });

    it('AC-3: ignores a read that answers after the check stopped', async () => {
        // Arrange: a slow read that confirms only after the deadline
        let answer: (value: unknown) => void = () => undefined;
        readMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_TIMEOUT_MS);
        });

        // Act
        await act(async () => {
            answer({ ok: true, data: { status: 'ACTIVE' } });
        });

        // Assert: the stopped check does not move the view
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
    });

    it('AC-3: pauses the reads while the tab is hidden and resumes when it is shown', async () => {
        // Arrange
        let visibility: DocumentVisibilityState = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });
        expect(readMock).toHaveBeenCalledTimes(1);

        // Act: hidden for a while
        visibility = 'hidden';
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS * 5);
        });

        // Assert: no reads while hidden
        expect(readMock).toHaveBeenCalledTimes(1);

        // Act: shown again
        visibility = 'visible';
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        // Assert
        expect(readMock).toHaveBeenCalledTimes(2);
    });

    it('AC-3: the deadline is wall clock, so time spent hidden counts toward it', async () => {
        // Arrange
        let visibility: DocumentVisibilityState = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );

        // Act: hidden past the whole deadline, then shown
        visibility = 'hidden';
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_TIMEOUT_MS + 1000);
        });
        visibility = 'visible';
        await act(async () => {
            document.dispatchEvent(new Event('visibilitychange'));
        });

        // Assert
        expect(readMock).not.toHaveBeenCalled();
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
    });

    it('AC-3 review: a page opened in a background tab starts its deadline on mount', async () => {
        // Arrange: the page mounts hidden (opened in a background tab)
        let visibility: DocumentVisibilityState = 'hidden';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        readMock.mockResolvedValue({ ok: true, data: { status: 'PENDING_AUTHORIZATION' } });
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="PENDING_AUTHORIZATION"
            />
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_TIMEOUT_MS - 1000);
        });
        expect(readMock).not.toHaveBeenCalled();

        // Act: first shown just before the deadline, then the deadline passes
        visibility = 'visible';
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });

        // Assert: no fresh two-minute window; the actions came back with the warning
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('stillProcessing');
    });
});

describe('SubscriptionReturn retry', () => {
    it('locks the button so a double click starts exactly one checkout', async () => {
        let resolveStart: (value: unknown) => void = () => undefined;
        startMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveStart = resolve;
                })
        );
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
                declaredPayerEmail="mp@example.test"
            />
        );
        const button = screen.getByTestId('subscription-return-retry') as HTMLButtonElement;

        await act(async () => {
            fireEvent.click(button);
            fireEvent.click(button);
        });

        expect(startMock).toHaveBeenCalledTimes(1);
        expect(startMock).toHaveBeenCalledWith({
            billingOptionId: OPTION,
            payerEmail: 'mp@example.test'
        });
        expect(button.disabled).toBe(true);
        await act(async () => {
            resolveStart({ ok: false, error: { status: 503, reason: 'PROVIDER_BUSY' } });
        });
        expect(button.disabled).toBe(false);
    });

    it('reuses the declared email without showing the email field', () => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
                declaredPayerEmail="mp@example.test"
            />
        );

        expect(screen.queryByTestId('subscription-return-payer-email')).toBeNull();
    });

    it('asks for the payer email when the attempt stored none and never defaults silently', async () => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
            />
        );
        const input = screen.getByTestId('subscription-return-payer-email') as HTMLInputElement;
        const hint = input.parentElement?.querySelector('p[id$="-hint"]');
        expect(hint).not.toBeNull();
        expect(
            hint!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(input.getAttribute('aria-describedby')?.split(/\s+/)).toContain(hint!.id);
        expect(input.value).toBe('account@example.test');

        fireEvent.change(input, { target: { value: 'not-an-email' } });
        await act(async () => {
            fireEvent.click(screen.getByTestId('subscription-return-retry'));
        });

        expect(startMock).not.toHaveBeenCalled();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        const error = screen.getByRole('alert');
        expect(input.getAttribute('aria-describedby')?.split(/\s+/)).toContain(error.id);
    });

    it('unlocks the button when the page is restored from the bfcache', async () => {
        startMock.mockReturnValue(new Promise(() => undefined));
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="CHARGE_DECLINED"
                declaredPayerEmail="mp@example.test"
            />
        );
        const button = screen.getByTestId('subscription-return-retry') as HTMLButtonElement;
        await act(async () => {
            fireEvent.click(button);
        });
        expect(button.disabled).toBe(true);

        act(() => {
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
        });
        expect(button.disabled).toBe(true);
        act(() => {
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });

        expect(button.disabled).toBe(false);
    });
});

describe('SubscriptionReturn recheck action', () => {
    it('offers "check again" when the server read failed (unknown)', () => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus={null}
            />
        );

        expect(screen.getByTestId('subscription-return').dataset.view).toBe('unknown');
        expect(screen.getByText('billing.checkout.return.unknown.refresh')).toBeTruthy();
    });
});
