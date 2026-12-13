/**
 * HOS-2767 AC-2 (review round 3): the protected detail read of the returning attempt failed,
 * but the card list has it pending. The page feeds the island what `resolveReturnCardState`
 * answers, so these tests render exactly that: the server-rendered `hidden`, the starting status
 * and the card flag, on the first load and on the marked (`refreshed=1`) load.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/components/billing/SubscriptionReturn.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../src/lib/i18n', () => ({
    createTranslations: () => ({ t: (key: string) => key })
}));

const readMock = vi.fn();
vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: {
        read: (...args: unknown[]) => readMock(...args),
        start: vi.fn()
    }
}));

import { SubscriptionReturn } from '../../../src/components/billing/SubscriptionReturn.client';
import {
    RETURN_POLL_INTERVAL_MS,
    resolveReturnCardState
} from '../../../src/lib/billing/subscription-return';

const SUB = '123e4567-e89b-42d3-a456-426614174000';

/** Renders the page's server output for a failed detail read over an owned pending card. */
function renderFailedDetailRead(options: { readonly alreadyRefreshed: boolean }) {
    const state = resolveReturnCardState({
        returnStatus: null,
        cardStatus: 'PENDING_AUTHORIZATION'
    });
    const sections = document.createElement('div');
    sections.dataset.subscriptionSections = '';
    sections.toggleAttribute('hidden', state.hideSections);
    document.body.append(sections);
    const hiddenAtFirstPaint = sections.hidden;
    const reload = vi.fn();
    render(
        <SubscriptionReturn
            locale="es"
            subscriptionId={SUB}
            billingOptionId={null}
            accountEmail="account@example.test"
            declaredPayerEmail={null}
            controlsSections
            initialStatus={state.initialStatus}
            cardConfirmed={state.cardConfirmed}
            alreadyRefreshed={options.alreadyRefreshed}
            refreshPage={reload}
        />
    );
    return { sections, hiddenAtFirstPaint, reload };
}

beforeEach(() => {
    vi.useFakeTimers();
    readMock.mockReset();
});
afterEach(() => {
    cleanup();
    document.querySelector('[data-subscription-sections]')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('HOS-2767 AC-2: a failed detail read over an owned pending card', () => {
    it('initial load: hides the actions from the first paint and polls instead of «unknown»', async () => {
        // Arrange
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });

        // Act
        const { sections, hiddenAtFirstPaint, reload } = renderFailedDetailRead({
            alreadyRefreshed: false
        });

        // Assert: checking, actions hidden before and after hydration
        expect(hiddenAtFirstPaint).toBe(true);
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('processing');
        expect(sections.hidden).toBe(true);

        // Act: the poll confirms over the stale card
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        // Assert: one automatic refresh, actions still hidden while it navigates
        expect(readMock).toHaveBeenCalledWith({ subscriptionId: SUB });
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).toHaveBeenCalledTimes(1);
        expect(sections.hidden).toBe(true);
    });

    it('marked load: polls, confirms, keeps the stale card hidden and never reloads again', async () => {
        // Arrange
        readMock.mockResolvedValue({ ok: true, data: { status: 'ACTIVE' } });

        // Act
        const { sections, hiddenAtFirstPaint, reload } = renderFailedDetailRead({
            alreadyRefreshed: true
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(RETURN_POLL_INTERVAL_MS);
        });

        // Assert
        expect(hiddenAtFirstPaint).toBe(true);
        expect(screen.getByTestId('subscription-return').dataset.view).toBe('confirmed');
        expect(reload).not.toHaveBeenCalled();
        expect(sections.hidden).toBe(true);
        expect(screen.getByTestId('subscription-return-refresh')).toBeTruthy();
    });
});
