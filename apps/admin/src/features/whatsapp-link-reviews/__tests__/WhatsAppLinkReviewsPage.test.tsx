/**
 * @file WhatsAppLinkReviewsPage.test.tsx
 * Admin queue of WhatsApp link reviews (HOS-2939): rows and the notice-pending
 * indicator, the status filter, the detail with its holder and requester, the
 * actions gated by `canResolve`, the reason dialogs refusing a short reason, and
 * the 409 handling.
 */
import { trans } from '@repo/i18n';
import type { WhatsAppLinkReviewDetail, WhatsAppLinkReviewListItem } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppLinkReviewsPage } from '../WhatsAppLinkReviewsPage';

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';
const KEY = 'admin-pages.whatsappLinkReviews';

const mocks = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    addToast: vi.fn(),
    listArgs: vi.fn(),
    detailArgs: vi.fn(),
    error: { status: undefined as number | undefined, code: undefined as string | undefined },
    items: [] as unknown[],
    detail: null as unknown
}));

vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, string>) =>
            key.startsWith('validation.')
                ? (trans.es[key] ?? key)
                : params
                  ? `${key}|${JSON.stringify(params)}`
                  : key,
        locale: 'es'
    })
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: mocks.addToast }) }));
vi.mock('../hooks', async () => {
    const actual = await vi.importActual<typeof import('../hooks')>('../hooks');
    return {
        ...actual,
        readWhatsAppLinkReviewError: () => ({
            status: mocks.error.status,
            code: mocks.error.code
        }),
        useResolveWhatsAppLinkReviewMutation: () => ({
            mutateAsync: mocks.mutateAsync,
            isPending: false
        }),
        useWhatsAppLinkReviewsQuery: (args: unknown) => {
            mocks.listArgs(args);
            return {
                isLoading: false,
                isError: false,
                data: { total: mocks.items.length, page: 1, pageSize: 20, items: mocks.items }
            };
        },
        useWhatsAppLinkReviewQuery: (args: { id: string | null }) => {
            mocks.detailArgs(args);
            return {
                isLoading: false,
                isError: false,
                data: args.id ? mocks.detail : undefined
            };
        }
    };
});

const holder = {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    email: 'vieja@example.com',
    displayName: 'Cuenta Vieja',
    lifecycleState: 'ACTIVE',
    deleted: false
};

function item(overrides: Partial<WhatsAppLinkReviewListItem> = {}): WhatsAppLinkReviewListItem {
    return {
        id: REVIEW_ID,
        phoneE164: '+5493442111111',
        status: 'PENDING',
        requestedAt: '2026-11-01T10:00:00.000Z',
        resolvedAt: null,
        activeLinkLinkedAt: '2026-10-01T10:00:00.000Z',
        whatsappNoticePending: false,
        ...overrides
    };
}

function detail(overrides: Partial<WhatsAppLinkReviewDetail> = {}): WhatsAppLinkReviewDetail {
    return {
        ...item(),
        resolutionReason: null,
        resolvedBy: null,
        requesterNotifiedAt: null,
        activeLink: {
            id: 'cccccccc-0000-4000-8000-000000000003',
            linkedAt: '2026-10-01T10:00:00.000Z',
            account: holder
        },
        requesterAccount: null,
        canResolve: true,
        ...overrides
    };
}

function openDetail() {
    fireEvent.click(screen.getByText(`${KEY}.viewDetail`));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.error.status = undefined;
    mocks.error.code = undefined;
    mocks.items = [item()];
    mocks.detail = detail();
    mocks.mutateAsync.mockResolvedValue({ id: REVIEW_ID, status: 'REVOKED' });
});

describe('WhatsAppLinkReviewsPage', () => {
    describe('list', () => {
        it('lists the full number and the status, asking for PENDING by default', () => {
            // Arrange + Act
            render(<WhatsAppLinkReviewsPage />);

            // Assert
            expect(screen.getByText('+5493442111111')).toBeInTheDocument();
            expect(screen.getByText(`${KEY}.status.PENDING`)).toBeInTheDocument();
            expect(mocks.listArgs).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'PENDING', page: 1 })
            );
        });

        it('marks a row whose WhatsApp notice has not been delivered', () => {
            mocks.items = [
                item({ whatsappNoticePending: true }),
                item({ id: '22222222-2222-4222-8222-222222222222', phoneE164: '+5493442222222' })
            ];
            render(<WhatsAppLinkReviewsPage />);

            expect(screen.getAllByTestId('notice-pending')).toHaveLength(1);
        });

        it('shows no notice indicator when nothing is owed to the requester', () => {
            render(<WhatsAppLinkReviewsPage />);
            expect(screen.queryByTestId('notice-pending')).not.toBeInTheDocument();
        });

        it('asks for the chosen status when the filter changes', () => {
            render(<WhatsAppLinkReviewsPage />);

            fireEvent.change(screen.getByRole('combobox'), { target: { value: 'REVOKED' } });

            expect(mocks.listArgs).toHaveBeenLastCalledWith(
                expect.objectContaining({ status: 'REVOKED', page: 1 })
            );
        });

        it('shows the empty message when there are no requests', () => {
            mocks.items = [];
            render(<WhatsAppLinkReviewsPage />);
            expect(screen.getByText(`${KEY}.empty`)).toBeInTheDocument();
        });
    });

    describe('detail', () => {
        it('shows nothing of the detail until a row is opened', () => {
            render(<WhatsAppLinkReviewsPage />);
            expect(screen.queryByText(`${KEY}.detail.title`)).not.toBeInTheDocument();
            expect(mocks.detailArgs).toHaveBeenLastCalledWith({ id: null });
        });

        it('shows the account holding the number, when it was linked and an unknown requester', () => {
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            expect(mocks.detailArgs).toHaveBeenLastCalledWith({ id: REVIEW_ID });
            expect(screen.getByText('vieja@example.com')).toBeInTheDocument();
            expect(screen.getByText('Cuenta Vieja')).toBeInTheDocument();
            expect(screen.getByText('ACTIVE')).toBeInTheDocument();
            expect(screen.getByTestId('holder-linked-at')).toHaveTextContent(
                `${KEY}.detail.holder.linkedAt`
            );
            expect(screen.getByTestId('requester-unknown')).toHaveTextContent(
                `${KEY}.detail.requester.unknown`
            );
            expect(screen.queryByTestId('account-deleted')).not.toBeInTheDocument();
        });

        it('shows the requester account and the deleted flag when known', () => {
            mocks.detail = detail({
                requesterAccount: { ...holder, email: 'nueva@example.com', deleted: true }
            });
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            expect(screen.getByText('nueva@example.com')).toBeInTheDocument();
            expect(screen.getByTestId('account-deleted')).toBeInTheDocument();
            expect(screen.queryByTestId('requester-unknown')).not.toBeInTheDocument();
        });

        it('shows the notice-pending indicator in the detail', () => {
            mocks.detail = detail({ whatsappNoticePending: true });
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            const panel = screen.getByRole('region', { name: `${KEY}.detail.title` });
            expect(within(panel).getByTestId('notice-pending')).toBeInTheDocument();
        });

        it('shows the resolution reason and date of a resolved request, with no actions', () => {
            mocks.detail = detail({
                status: 'REVOKED',
                canResolve: false,
                resolvedAt: '2026-11-02T10:00:00.000Z',
                resolutionReason: 'El dueno confirmo que el numero ya no es suyo'
            });
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            expect(
                screen.getByText('El dueno confirmo que el numero ya no es suyo')
            ).toBeInTheDocument();
            expect(screen.queryByText(`${KEY}.detail.revoke`)).not.toBeInTheDocument();
            expect(screen.queryByText(`${KEY}.detail.reject`)).not.toBeInTheDocument();
            expect(screen.queryByTestId('superseded-notice')).not.toBeInTheDocument();
        });

        it('offers both actions when the request can be resolved', () => {
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            expect(screen.getByText(`${KEY}.detail.revoke`)).toBeInTheDocument();
            expect(screen.getByText(`${KEY}.detail.reject`)).toBeInTheDocument();
        });

        it('offers no action and says nothing is left to do for a SUPERSEDED request', () => {
            mocks.detail = detail({ status: 'SUPERSEDED', canResolve: false, activeLink: null });
            render(<WhatsAppLinkReviewsPage />);

            openDetail();

            expect(screen.queryByText(`${KEY}.detail.revoke`)).not.toBeInTheDocument();
            expect(screen.queryByText(`${KEY}.detail.reject`)).not.toBeInTheDocument();
            expect(screen.getByTestId('superseded-notice')).toHaveTextContent(
                `${KEY}.detail.supersededNotice`
            );
        });

        it('closes the detail', () => {
            render(<WhatsAppLinkReviewsPage />);
            openDetail();

            fireEvent.click(screen.getByText(`${KEY}.detail.close`));

            expect(screen.queryByText(`${KEY}.detail.title`)).not.toBeInTheDocument();
        });
    });

    describe('revoke dialog', () => {
        it('names the number and the account that loses it', () => {
            render(<WhatsAppLinkReviewsPage />);
            openDetail();

            fireEvent.click(screen.getByText(`${KEY}.detail.revoke`));

            expect(
                screen.getByText(`${KEY}.revokeDialog.description`, { exact: false })
            ).toHaveTextContent('+5493442111111 · vieja@example.com');
        });

        it('warns about the old account, blocks a short reason and sends a valid one', async () => {
            render(<WhatsAppLinkReviewsPage />);
            openDetail();

            fireEvent.click(screen.getByText(`${KEY}.detail.revoke`));
            expect(
                screen.getByText(`${KEY}.revokeDialog.description`, { exact: false })
            ).toBeInTheDocument();
            const field = screen.getByLabelText(`${KEY}.revokeDialog.reasonLabel`);

            fireEvent.click(screen.getByText(`${KEY}.revokeDialog.confirm`));
            expect(await screen.findByRole('alert')).toHaveTextContent(
                'El motivo debe tener al menos 10 caracteres'
            );
            expect(mocks.mutateAsync).not.toHaveBeenCalled();

            fireEvent.change(field, { target: { value: 'corto' } });
            fireEvent.click(screen.getByText(`${KEY}.revokeDialog.confirm`));
            await screen.findByRole('alert');
            expect(mocks.mutateAsync).not.toHaveBeenCalled();

            fireEvent.change(field, { target: { value: '  El dueno ya no usa el numero  ' } });
            fireEvent.click(screen.getByText(`${KEY}.revokeDialog.confirm`));

            await waitFor(() =>
                expect(mocks.mutateAsync).toHaveBeenCalledWith({
                    id: REVIEW_ID,
                    resolution: 'revoke',
                    reason: 'El dueno ya no usa el numero'
                })
            );
            await waitFor(() =>
                expect(mocks.addToast).toHaveBeenCalledWith({
                    variant: 'success',
                    message: `${KEY}.revoked`
                })
            );
        });

        it('refuses a reason longer than 500 characters', async () => {
            render(<WhatsAppLinkReviewsPage />);
            openDetail();
            fireEvent.click(screen.getByText(`${KEY}.detail.revoke`));

            fireEvent.change(screen.getByLabelText(`${KEY}.revokeDialog.reasonLabel`), {
                target: { value: 'x'.repeat(501) }
            });
            fireEvent.click(screen.getByText(`${KEY}.revokeDialog.confirm`));

            expect(await screen.findByRole('alert')).toHaveTextContent(
                'El motivo no puede superar los 500 caracteres'
            );
            expect(mocks.mutateAsync).not.toHaveBeenCalled();
        });
    });

    describe('reject dialog', () => {
        it('says the requester will not see the reason and sends the rejection', async () => {
            mocks.mutateAsync.mockResolvedValue({ id: REVIEW_ID, status: 'REJECTED' });
            render(<WhatsAppLinkReviewsPage />);
            openDetail();

            fireEvent.click(screen.getByText(`${KEY}.detail.reject`));
            expect(
                screen.getByText(`${KEY}.rejectDialog.description`, { exact: false })
            ).toBeInTheDocument();

            fireEvent.click(screen.getByText(`${KEY}.rejectDialog.confirm`));
            await screen.findByRole('alert');
            expect(mocks.mutateAsync).not.toHaveBeenCalled();

            fireEvent.change(screen.getByLabelText(`${KEY}.rejectDialog.reasonLabel`), {
                target: { value: 'No hay prueba de que el numero sea suyo' }
            });
            fireEvent.click(screen.getByText(`${KEY}.rejectDialog.confirm`));

            await waitFor(() =>
                expect(mocks.mutateAsync).toHaveBeenCalledWith({
                    id: REVIEW_ID,
                    resolution: 'reject',
                    reason: 'No hay prueba de que el numero sea suyo'
                })
            );
            await waitFor(() =>
                expect(mocks.addToast).toHaveBeenCalledWith({
                    variant: 'success',
                    message: `${KEY}.rejected`
                })
            );
        });
    });

    describe('errors', () => {
        it('toasts the not-pending message on a 409 and closes the dialog', async () => {
            mocks.error.status = 409;
            mocks.error.code = 'LINK_REVIEW_NOT_PENDING';
            mocks.mutateAsync.mockRejectedValue(new Error('409'));
            render(<WhatsAppLinkReviewsPage />);
            openDetail();
            fireEvent.click(screen.getByText(`${KEY}.detail.revoke`));
            fireEvent.change(screen.getByLabelText(`${KEY}.revokeDialog.reasonLabel`), {
                target: { value: 'El dueno ya no usa el numero' }
            });

            fireEvent.click(screen.getByText(`${KEY}.revokeDialog.confirm`));

            await waitFor(() =>
                expect(mocks.addToast).toHaveBeenCalledWith({
                    variant: 'error',
                    message: `${KEY}.conflict.notPending`
                })
            );
            expect(screen.queryByText(`${KEY}.revokeDialog.title`)).not.toBeInTheDocument();
        });

        it('keeps the dialog open with a generic error on any other failure', async () => {
            mocks.error.status = 500;
            mocks.mutateAsync.mockRejectedValue(new Error('500'));
            render(<WhatsAppLinkReviewsPage />);
            openDetail();
            fireEvent.click(screen.getByText(`${KEY}.detail.reject`));
            fireEvent.change(screen.getByLabelText(`${KEY}.rejectDialog.reasonLabel`), {
                target: { value: 'No hay prueba de que el numero sea suyo' }
            });

            fireEvent.click(screen.getByText(`${KEY}.rejectDialog.confirm`));

            expect(await screen.findByRole('alert')).toHaveTextContent('error.form.save-failed');
            expect(mocks.addToast).not.toHaveBeenCalled();
        });
    });
});
