import type { WhatsAppLinkReviewDetail } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppLinkReviewsPage } from '@/features/whatsapp-link-reviews/WhatsAppLinkReviewsPage';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));

const review: WhatsAppLinkReviewDetail = {
    id: '11111111-1111-4111-8111-111111111111',
    phoneE164: '+5493442111111',
    status: 'PENDING',
    requestedAt: '2026-11-01T10:00:00.000Z',
    resolvedAt: null,
    activeLinkLinkedAt: null,
    whatsappNoticePending: false,
    resolutionReason: null,
    resolvedBy: null,
    requesterNotifiedAt: null,
    activeLink: null,
    requesterAccount: null,
    canResolve: true
};
const draft = 'No se pudo verificar quién usa el número';
const options = [
    ['PENDING', 'Pendientes'],
    ['REVOKED', 'Revocados'],
    ['REJECTED', 'Rechazados'],
    ['SUPERSEDED', 'Reemplazados']
];

async function submit({ status, error }: { status: number; error: Record<string, unknown> }) {
    const base = '/api/v1/admin/whatsapp-assistant/link-reviews';
    const post = vi.fn();
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        const path = new URL(input, 'http://localhost').pathname;
        if (path === `${base}/${review.id}/reject` && init?.method === 'POST') {
            post(init.body);
            return Response.json({ success: false, error }, { status });
        }
        if (path === base) return Response.json({ data: { items: [review], total: 1 } });
        if (path === `${base}/${review.id}`) return Response.json({ data: review });
        throw new Error('Unexpected test request');
    });
    renderWithProviders(<WhatsAppLinkReviewsPage />);
    expect(
        within(screen.getByRole('combobox'))
            .getAllByRole('option')
            .map((option) => [(option as HTMLOptionElement).value, option.textContent])
    ).toEqual(options);
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }));
    fireEvent.click(await screen.findByRole('button', { name: /Rechazar/ }));
    const dialog = screen.getByRole('dialog');
    const field = within(dialog).getByRole('textbox', { name: /Motivo del rechazo/ });
    const save = within(dialog).getByRole('button', { name: 'Rechazar' });
    fireEvent.change(field, { target: { value: draft } });
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith(JSON.stringify({ reason: draft })));
    return { dialog, field, save };
}

afterEach(() => {
    addToast.mockClear();
    vi.unstubAllGlobals();
});

describe('WhatsApp link review save refusals', () => {
    it('passes a 400 response body to the door and keeps the draft', async () => {
        const { dialog, field, save } = await submit({
            status: 400,
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: [
                    {
                        field: 'reason',
                        messageKey: 'zodError.whatsappLinkReview.reason.min',
                        code: 'TOO_SMALL'
                    }
                ]
            }
        });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
            'Revisá el campo marcado.'
        );
        expect(field).toHaveAccessibleDescription(/motivo/i);
        expect(field).toHaveValue(draft);
        expect(save).toBeEnabled();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('keeps the dialog and reason after a 500 without a success toast', async () => {
        const { dialog, field, save } = await submit({
            status: 500,
            error: { code: 'INTERNAL_ERROR' }
        });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Error al guardar');
        expect(field).toHaveValue(draft);
        expect(save).toBeEnabled();
        expect(addToast).not.toHaveBeenCalled();
    });

    it.each([
        { status: 409, code: 'CONFLICT' },
        { status: 400, code: 'LINK_REVIEW_NOT_PENDING' }
    ])('notifies and closes for $status $code without a success toast', async ({
        status,
        code
    }) => {
        await submit({ status, error: { code } });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(addToast.mock.calls).toEqual([
            [
                {
                    variant: 'error',
                    message:
                        'Este pedido ya fue resuelto o quedó reemplazado porque el dueño desvinculó el número. Se actualizó la lista.'
                }
            ]
        ]);
    });
});
