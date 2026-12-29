/**
 * @file ReferralsPanel.agreement.test.tsx
 * @description The referrals island for a customer whose only title is a
 * commercial agreement (HOS-3437, AC-13.9): the summary, the list and one
 * sentence, with no code, no link and no share button. Every other customer
 * keeps today's screen (AC-13.12). Runs against the real copy, so a missing key
 * fails here.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMine = vi.fn();
const mockMarkSeen = vi.fn();

vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: {
        getMine: (...args: unknown[]) => mockGetMine(...args),
        markSeen: (...args: unknown[]) => mockMarkSeen(...args)
    }
}));

import { ReferralsPanel } from '../../../../src/components/account/referrals/ReferralsPanel.client';

const READ_AT = '2026-12-18T09:59:00.000Z';
const NOTICE =
    'El programa de referidos no está disponible con un plan acordado, pero acá seguís viendo tus referidos y tus meses.';

const REFERRAL = {
    id: '55555555-5555-4555-8555-555555555555',
    status: 'REWARDED',
    createdAt: '2026-12-01T10:00:00.000Z',
    qualifiedAt: '2026-12-10T10:00:00.000Z',
    rewardKind: 'BANKED_MONTH',
    rewardStatus: 'PENDING_APPLICATION',
    refereeDisplayName: 'Lucía',
    isNew: true
};

const history = (referrals: readonly (typeof REFERRAL)[]) => ({
    enabled: true,
    program: { rewardMonths: 1, annualCapMonths: 6 },
    readAt: READ_AT,
    referrals,
    summary: { monthsApplied: 2, monthsBanked: 1, capRemainingMonths: 3 }
});

const agreementOnly = (referrals: readonly (typeof REFERRAL)[] = [REFERRAL]) => ({
    ok: true,
    data: { eligible: false, reason: 'AGREEMENT_ONLY', ...history(referrals) }
});

const eligible = (referrals: readonly (typeof REFERRAL)[] = [REFERRAL]) => ({
    ok: true,
    data: {
        eligible: true,
        code: 'AB3K9X2Q',
        link: 'https://hospeda.com.ar/r/AB3K9X2Q/',
        ...history(referrals)
    }
});

/** Renders the panel and waits until it left the loading state. */
const renderSettled = async ({
    locale = 'es',
    state = 'ready'
}: {
    readonly locale?: 'es' | 'en' | 'pt';
    readonly state?: string;
} = {}) => {
    const { container } = render(<ReferralsPanel locale={locale} />);
    await waitFor(() =>
        expect(container.querySelector('[data-state]')).toHaveAttribute('data-state', state)
    );
    return { container };
};

beforeEach(() => {
    mockMarkSeen.mockResolvedValue({ ok: true, data: { seenAt: READ_AT } });
    // The browser CAN share, so an absent share button is a decision of the panel.
    Object.defineProperty(navigator, 'share', {
        value: vi.fn(async () => {}),
        configurable: true,
        writable: true
    });
});

afterEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
        writable: true
    });
});

describe('ReferralsPanel — agreement only (HOS-3437, AC-13.9)', () => {
    it('shows the notice, the months and the past referrals', async () => {
        mockGetMine.mockResolvedValue(agreementOnly());

        const { container } = await renderSettled();

        expect(screen.getByText(NOTICE)).toBeInTheDocument();
        expect(container.querySelector('[data-summary="applied"]')).toHaveTextContent('2 meses');
        expect(container.querySelector('[data-summary="banked"]')).toHaveTextContent('1 mes');
        expect(container.querySelector('[data-summary="capRemaining"]')).toHaveTextContent(
            '3 meses'
        );
        expect(screen.getByText('Lucía')).toBeInTheDocument();
        expect(screen.getByText('Mes guardado · Pendiente de aplicar')).toBeInTheDocument();
        expect(screen.getByText('Nuevo')).toBeInTheDocument();
    });

    it('announces the notice as a status, never as an interrupting alert', async () => {
        mockGetMine.mockResolvedValue(agreementOnly());

        await renderSettled();

        expect(screen.getByText(NOTICE).closest('[role]')).toHaveAttribute('role', 'status');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows no code, no link and no share button, even when the browser can share', async () => {
        mockGetMine.mockResolvedValue(agreementOnly());

        const { container } = await renderSettled();

        expect(screen.queryByTestId('referrals-hero')).toBeNull();
        expect(screen.queryByTestId('referrals-code')).toBeNull();
        expect(screen.queryByTestId('referrals-whatsapp-share')).toBeNull();
        expect(screen.queryByText('Tu enlace de referido')).toBeNull();
        expect(container.querySelectorAll('button, a, input')).toHaveLength(0);
    });

    it('never asks to share a link in the empty list', async () => {
        mockGetMine.mockResolvedValue(agreementOnly([]));

        const { container } = await renderSettled();

        expect(screen.getByText('Todavía no tenés referidos')).toBeInTheDocument();
        expect(container.textContent).not.toMatch(/enlace/i);
    });

    it('marks the shown referrals as seen, so the pending item clears', async () => {
        mockGetMine.mockResolvedValue(agreementOnly());

        await renderSettled();

        await waitFor(() => expect(mockMarkSeen).toHaveBeenCalledTimes(1));
        expect(mockMarkSeen).toHaveBeenCalledWith({ readAt: READ_AT });
    });

    it.each([
        ['en', /not available with an agreed plan/],
        ['pt', /não está disponível com um plano acordado/]
    ] as const)('says it in %s', async (locale, notice) => {
        mockGetMine.mockResolvedValue(agreementOnly());

        await renderSettled({ locale });

        expect(screen.getByText(notice)).toBeInTheDocument();
    });
});

describe('ReferralsPanel — every other customer is unchanged (HOS-3437, AC-13.12)', () => {
    it('keeps the code, the link, the share buttons and the list, with no notice', async () => {
        mockGetMine.mockResolvedValue(eligible());

        const { container } = await renderSettled();

        expect(screen.getByTestId('referrals-code')).toHaveTextContent('AB3K9X2Q');
        expect(screen.getByDisplayValue('https://hospeda.com.ar/r/AB3K9X2Q/')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Compartir' })).toBeInTheDocument();
        expect(screen.getByTestId('referrals-whatsapp-share')).toBeInTheDocument();
        expect(screen.getByText('Lucía')).toBeInTheDocument();
        expect(screen.queryByText(NOTICE)).toBeNull();
        // Hero first, then link, months and list: today's order.
        expect(
            [...container.querySelectorAll('h2')].map((heading) => heading.textContent?.trim())
        ).toEqual([
            'Ganás 1 mes gratis por cada referido que se vuelva cliente.',
            'Tu enlace de referido',
            'Tus meses',
            'Tus referidos'
        ]);
    });

    it('keeps the invitation to share in the empty list', async () => {
        mockGetMine.mockResolvedValue(eligible([]));

        await renderSettled();

        expect(
            screen.getByText(
                'Compartí tu enlace: cuando alguien se registre con él, lo vas a ver acá.'
            )
        ).toBeInTheDocument();
    });

    it('keeps the locked state for a customer with no title', async () => {
        mockGetMine.mockResolvedValue({ ok: true, data: { eligible: false, enabled: true } });

        const { container } = await renderSettled({ state: 'locked' });

        expect(container.querySelector('[data-summary]')).toBeNull();
        expect(screen.queryByText(NOTICE)).toBeNull();
        expect(mockMarkSeen).not.toHaveBeenCalled();
    });
});
