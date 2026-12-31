/**
 * @file ReferralsPanel.test.tsx
 * @description The Mi Cuenta referrals island (HOS-3058, AC-18): loading,
 * error with retry, locked (not eligible), ready with an empty list, ready
 * with referrals, the reward line of rewards that grant nothing, and the share
 * button with and without the Web Share API. Runs against the real es copy (no i18n mock), so a missing key
 * fails here.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockGetMine = vi.fn();
const mockMarkSeen = vi.fn();

vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: {
        getMine: (...args: unknown[]) => mockGetMine(...args),
        markSeen: (...args: unknown[]) => mockMarkSeen(...args)
    }
}));

import { ReferralsPanel } from '../../../../src/components/account/referrals/ReferralsPanel.client';

const LINK = 'https://hospeda.com.ar/r/AB3K9X2Q/';
const READ_AT = '2026-12-18T09:59:00.000Z';

const eligible = (referrals: readonly Record<string, unknown>[] = []) => ({
    ok: true,
    data: {
        eligible: true,
        enabled: true,
        code: 'AB3K9X2Q',
        link: LINK,
        program: { rewardMonths: 1, annualCapMonths: 6 },
        readAt: READ_AT,
        referrals,
        summary: { monthsApplied: 2, monthsBanked: 1, capRemainingMonths: 3 }
    }
});

const panel = (container: HTMLElement) =>
    container.querySelector('[data-state]') as HTMLElement | null;

const referral = (overrides: Record<string, unknown>) => ({
    id: '55555555-5555-4555-8555-555555555555',
    status: 'REWARDED',
    createdAt: '2026-12-01T10:00:00.000Z',
    qualifiedAt: '2026-12-10T10:00:00.000Z',
    rewardKind: 'COURTESY_MONTH',
    rewardStatus: 'APPLIED',
    refereeDisplayName: 'Lucía',
    ...overrides
});

/** Installs (or removes, with `undefined`) `navigator.share` for one test. */
const setShare = (share: ((data: ShareData) => Promise<void>) | undefined) => {
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
};

afterEach(() => {
    vi.clearAllMocks();
    setShare(undefined);
});

const WHATSAPP_PREFIX = 'https://wa.me/?text=';

describe('ReferralsPanel (HOS-3058)', () => {
    it('shows the loading state while the read is in flight', () => {
        // Arrange
        mockGetMine.mockReturnValue(new Promise(() => {}));

        // Act
        const { container } = render(<ReferralsPanel locale="es" />);

        // Assert
        expect(panel(container)).toHaveAttribute('data-state', 'loading');
    });

    it('shows an error with a retry that reads again', async () => {
        mockGetMine.mockResolvedValueOnce({
            ok: false,
            error: { status: 500, message: 'boom' }
        });
        mockGetMine.mockResolvedValueOnce(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'error'));
        fireEvent.click(screen.getByRole('button'));

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(mockGetMine).toHaveBeenCalledTimes(2);
    });

    it('shows the locked state, with no link, when the user may not refer', async () => {
        mockGetMine.mockResolvedValue({ ok: true, data: { eligible: false, enabled: true } });
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'locked'));
        expect(screen.getByText('Programa de referidos')).toBeInTheDocument();
        expect(container.querySelector('input')).toBeNull();
        expect(container.textContent).not.toContain('/r/');
    });

    it('shows a highlighted hero with the referral code prominently', async () => {
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        const hero = screen.getByTestId('referrals-hero');
        expect(hero).toHaveTextContent('Programa de referidos');
        expect(hero).toHaveTextContent('Tu código');
        expect(screen.getByTestId('referrals-code')).toHaveTextContent('AB3K9X2Q');
        expect(screen.getByTestId('referrals-whatsapp-share')).toHaveTextContent(
            'Compartir por WhatsApp'
        );
    });

    it('shows the link, the program values from the API, the summary and the empty list', async () => {
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(screen.getByDisplayValue(LINK)).toBeInTheDocument();
        expect(
            screen.getByText(/Ganás 1 mes gratis por cada referido que se vuelva cliente\./)
        ).toBeInTheDocument();
        expect(screen.getByText(/Podés ganar hasta 6 meses por año\./)).toBeInTheDocument();
        expect(container.querySelector('[data-summary="applied"]')).toHaveTextContent('2 meses');
        expect(container.querySelector('[data-summary="banked"]')).toHaveTextContent('1 mes');
        expect(container.querySelector('[data-summary="capRemaining"]')).toHaveTextContent(
            '3 meses'
        );
        expect(screen.getByText('Todavía no tenés referidos')).toBeInTheDocument();
    });

    it('lists each referral with its masked name, status and reward', async () => {
        mockGetMine.mockResolvedValue(
            eligible([
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    status: 'REWARDED',
                    createdAt: '2026-12-01T10:00:00.000Z',
                    qualifiedAt: '2026-12-10T10:00:00.000Z',
                    rewardKind: 'COURTESY_MONTH',
                    rewardStatus: 'APPLIED',
                    refereeDisplayName: 'Lucía'
                },
                {
                    id: '44444444-4444-4444-8444-444444444444',
                    status: 'SIGNED_UP',
                    createdAt: '2026-12-02T10:00:00.000Z',
                    qualifiedAt: null,
                    rewardKind: null,
                    rewardStatus: null,
                    refereeDisplayName: null
                }
            ])
        );
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(screen.getByText('Lucía')).toBeInTheDocument();
        expect(screen.getByText('Recompensado')).toBeInTheDocument();
        expect(screen.getByText('Mes gratis · Aplicado')).toBeInTheDocument();
        expect(screen.getByText('Persona sin nombre')).toBeInTheDocument();
        expect(screen.getByText('Registrado')).toBeInTheDocument();
        expect(screen.queryByText('Todavía no tenés referidos')).toBeNull();
    });

    it('P-120: an over-cap referral says it has no reward, not «Recompensado»', async () => {
        mockGetMine.mockResolvedValue(
            eligible([
                referral({
                    status: 'REWARDED',
                    rewardKind: 'BANKED_MONTH',
                    rewardStatus: 'OVER_CAP'
                })
            ])
        );
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(screen.getByText('Sin premio por tope anual')).toBeInTheDocument();
        expect(screen.queryByText('Recompensado')).toBeNull();
    });

    it.each([
        ['VOIDED', 'Anulado']
    ])('shows only the status for a %s reward, never the kind', async (rewardStatus, label) => {
        mockGetMine.mockResolvedValue(
            eligible([referral({ status: 'QUALIFIED', rewardKind: 'BANKED_MONTH', rewardStatus })])
        );
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(screen.getByText(label)).toBeInTheDocument();
        expect(screen.queryByText(/Mes guardado|Mes gratis/)).toBeNull();
    });

    it('shares the link through the Web Share API when the browser has it', async () => {
        const share = vi.fn(async () => {});
        setShare(share);
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        fireEvent.click(screen.getByRole('button', { name: 'Compartir' }));

        await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
        expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: LINK }));
    });

    it('swallows a dismissed share sheet', async () => {
        setShare(vi.fn(async () => Promise.reject(new DOMException('Abort', 'AbortError'))));
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        fireEvent.click(screen.getByRole('button', { name: 'Compartir' }));

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
    });

    it('without the Web Share API, offers only copy: no share button', async () => {
        setShare(undefined);
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        expect(screen.queryByRole('button', { name: 'Compartir' })).toBeNull();
        expect(screen.getByDisplayValue(LINK)).toBeInTheDocument();
    });
    describe('WhatsApp share (HOS-3102)', () => {
        it.each([
            ['with the Web Share API', true],
            ['without the Web Share API', false]
        ])('shows the WhatsApp link %s, opening a new tab safely', async (_label, hasShare) => {
            // Arrange
            setShare(hasShare ? vi.fn(async () => {}) : undefined);
            mockGetMine.mockResolvedValue(eligible());
            const { container } = render(<ReferralsPanel locale="es" />);
            await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));

            // Act
            const link = screen.getByTestId('referrals-whatsapp-share');

            // Assert
            expect(link).toHaveAttribute('target', '_blank');
            expect(link).toHaveAttribute('rel', 'noopener noreferrer');
            expect(link).toHaveTextContent('Compartir por WhatsApp');
            expect(link.querySelector('svg')).not.toBeNull();
        });

        it('builds wa.me/?text= with the encoded message and the personal link', async () => {
            mockGetMine.mockResolvedValue(eligible());
            const { container } = render(<ReferralsPanel locale="es" />);
            await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));

            const href = screen.getByTestId('referrals-whatsapp-share').getAttribute('href') ?? '';

            expect(href).toBe(
                `${WHATSAPP_PREFIX}${encodeURIComponent(`Te invito a Hospeda. Sumate con mi enlace: ${LINK}`)}`
            );
            // The link's own `:` and `/` are escaped: it cannot end the parameter early.
            expect(href).toContain('https%3A%2F%2Fhospeda.com.ar%2Fr%2FAB3K9X2Q%2F');
            expect(new URL(href).searchParams.get('text')).toBe(
                `Te invito a Hospeda. Sumate con mi enlace: ${LINK}`
            );
        });

        it.each([
            ['en', 'I invite you to Hospeda. Join with my link:', 'Share on WhatsApp'],
            [
                'pt',
                'Convido você para a Hospeda. Cadastre-se com o meu link:',
                'Compartilhar no WhatsApp'
            ]
        ] as const)('uses the %s copy', async (locale, message, label) => {
            mockGetMine.mockResolvedValue(eligible());
            const { container } = render(<ReferralsPanel locale={locale} />);
            await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));

            const link = screen.getByTestId('referrals-whatsapp-share');

            expect(link).toHaveTextContent(label);
            expect(new URL(link.getAttribute('href') ?? '').searchParams.get('text')).toBe(
                `${message} ${LINK}`
            );
        });
    });
});

describe('ReferralsPanel — referral updates (HOS-3144)', () => {
    it('badges only the rows the API flags as new', async () => {
        // Arrange
        mockMarkSeen.mockResolvedValue({ ok: true, data: { seenAt: '2026-12-18T10:00:00.000Z' } });
        mockGetMine.mockResolvedValue(
            eligible([
                referral({ id: '33333333-3333-4333-8333-333333333333', isNew: true }),
                referral({
                    id: '44444444-4444-4444-8444-444444444444',
                    refereeDisplayName: 'Mateo',
                    isNew: false
                })
            ])
        );

        // Act
        const { container } = render(<ReferralsPanel locale="es" />);

        // Assert
        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));
        const badges = screen.getAllByText('Nuevo');
        expect(badges).toHaveLength(1);
        const newRow = container.querySelector('[data-row="33333333-3333-4333-8333-333333333333"]');
        const oldRow = container.querySelector('[data-row="44444444-4444-4444-8444-444444444444"]');
        expect(newRow?.textContent).toContain('Nuevo');
        expect(oldRow?.textContent).not.toContain('Nuevo');
    });

    it('marks the referrals seen once, after the read that drew the badges, up to its readAt', async () => {
        mockMarkSeen.mockResolvedValue({ ok: true, data: { seenAt: '2026-12-18T10:00:00.000Z' } });
        mockGetMine.mockResolvedValue(eligible([referral({ isNew: true })]));

        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(mockMarkSeen).toHaveBeenCalledTimes(1));
        // The marker moves only up to the instant the rendered list was read.
        expect(mockMarkSeen).toHaveBeenCalledWith({ readAt: READ_AT });
        expect(mockGetMine.mock.invocationCallOrder[0]).toBeLessThan(
            mockMarkSeen.mock.invocationCallOrder[0] ?? 0
        );
        // The badges of this read stay on screen after the marker moved.
        expect(panel(container)).toHaveAttribute('data-state', 'ready');
        expect(screen.getByText('Nuevo')).toBeInTheDocument();
    });

    it('keeps the page usable when marking seen fails', async () => {
        mockMarkSeen.mockRejectedValue(new Error('network'));
        mockGetMine.mockResolvedValue(eligible([referral({ isNew: true })]));

        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(mockMarkSeen).toHaveBeenCalledTimes(1));
        expect(panel(container)).toHaveAttribute('data-state', 'ready');
    });

    it.each([
        ['locked', { ok: true, data: { eligible: false, enabled: true } }],
        ['error', { ok: false, error: { status: 500, message: 'boom' } }]
    ])('does not mark anything seen in the %s state', async (state, answer) => {
        mockGetMine.mockResolvedValue(answer);

        const { container } = render(<ReferralsPanel locale="es" />);

        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', state));
        expect(mockMarkSeen).not.toHaveBeenCalled();
    });
});

describe('ReferralsPanel: «Calificado» (P-324)', () => {
    it.each([
        ['QUALIFIED', true],
        ['REWARDED', false]
    ])('explains it only while a row is %s', async (status, explained) => {
        // Arrange
        mockGetMine.mockResolvedValue(
            eligible([referral({ status, rewardKind: null, rewardStatus: null })])
        );
        const { container } = render(<ReferralsPanel locale="es" />);

        // Act
        await waitFor(() => expect(panel(container)).toHaveAttribute('data-state', 'ready'));

        // Assert
        expect(screen.queryByText(/Falta asignar tu premio/) !== null).toBe(explained);
    });
});
