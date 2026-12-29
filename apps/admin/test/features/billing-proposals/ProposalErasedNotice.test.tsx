/** The existing detail is the single read-only erasure view (HOS-3324). */
import { PermissionEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProposalDetailPage } from '@/features/billing-proposals/components/detail/ProposalDetailPage';
import { getProposalActions } from '@/features/billing-proposals/lib/proposal-actions';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal, sendVersion } from './send-fixtures';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ]
}));

beforeEach(() => vi.stubEnv('VITE_API_URL', 'http://api.test'));
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('erased proposal detail', () => {
    it('retains terms, dates and the answer beside the status, without actions or downloads', async () => {
        const version = {
            ...sendVersion,
            recipientName: '',
            recipientEmail: '',
            document: null,
            content: {
                ...sendVersion.content,
                lines: [
                    {
                        ...sendVersion.content.lines[0],
                        entitlements: [{ key: 'publish', label: 'Publicar', quota: null }],
                        limits: [{ key: 'photos', label: 'Fotos', value: 20 }],
                        complements: [
                            {
                                addonId: sendProposal.id,
                                addonVersionId: sendProposal.id,
                                slug: 'extra',
                                name: 'Fotos extra',
                                quantity: 2
                            }
                        ]
                    }
                ]
            }
        };
        const fetchMock = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            ...sendProposal,
                            status: 'ERASED',
                            erasedAt: '2028-12-11T02:00:00Z',
                            showsOutcome: 'ACCEPTED',
                            outcome: 'ACCEPTED',
                            outcomeVersionNumber: 1,
                            outcomeAt: '2026-12-02T02:00:00Z',
                            outcomeByName: 'Staff',
                            defaultEmail: null,
                            versions: [version]
                        }
                    })
                )
        );
        vi.stubGlobal('fetch', fetchMock);
        renderWithProviders(<ProposalDetailPage id={sendProposal.id} />);
        await screen.findByRole('heading', { name: 'P-0042' });
        expect(screen.getByRole('note')).toHaveTextContent(
            'Datos personales borrados el 10/12/2028'
        );
        expect(
            screen.getByText('Datos borrados', { selector: 'div' }).parentElement
        ).toHaveTextContent('Aceptada');
        for (const text of ['Publicar', 'Fotos: 20', 'Fotos extra × 2', 'Mensual', 'Manual']) {
            expect(screen.getAllByText(text).length).toBeGreaterThan(0);
        }
        expect(document.body.textContent?.replace(/\s/g, ' ')).toContain('$ 100,00 ARS');
        expect(screen.getAllByText(/31\/12\/2099/).length).toBeGreaterThan(0);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(fetchMock.mock.calls).toHaveLength(1);
    });

    it.each([
        true,
        false
    ])('offers no action even with hasDraft=%s and an unexpired version', (hasDraft) => {
        expect(
            getProposalActions({ status: 'ERASED', hasDraft, lastIssued: { isExpired: false } })
        ).toEqual([]);
    });
});
