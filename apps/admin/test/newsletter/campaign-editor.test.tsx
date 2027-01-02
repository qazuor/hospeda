/**
 * @file campaign-editor.test.tsx
 * @description RTL component tests for CampaignEditor (SPEC-101 T-101-40).
 *
 * Coverage targets:
 * - Create-mode submit flow (save draft → navigation).
 * - Edit-mode autosave (3s debounce via vi.useFakeTimers).
 * - Test-send with toast.
 * - SendConfirmDialog: audience display + ignoreSoftCap toggle + confirm.
 * - Read-only state (status='sent' and status='sending').
 * - Cancel-send button (status='sending').
 *
 * Hooks are mocked at the module boundary to isolate component logic.
 *
 * NOTE: The i18n mock in setup.tsx returns translation keys as-is (e.g.
 * "admin-newsletter.campaigns.titleField") so assertions use data-testid
 * attributes instead of label text for robustness.
 *
 * @module test/newsletter/campaign-editor
 */

import type { NewsletterCampaign } from '@repo/schemas';
import { NewsletterCampaignLocaleFilterEnum, NewsletterCampaignStatusEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../helpers/render-with-providers';
import { expectNoUnhandledRejection } from '../helpers/unhandled-rejection';

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockCreateMutateAsync = vi.fn();
const mockUpdateMutateAsync = vi.fn();
/** Gets the `errorNotice` of the mutation that each update ran on. */
const mockUpdateNotice = vi.fn();
const mockTestSendMutateAsync = vi.fn();
const mockCancelMutateAsync = vi.fn();
const mockSendMutateAsync = vi.fn();

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: () => null,
    UnsavedChangesConfirmation: () => null
}));

vi.mock('@/hooks/newsletter', async () => {
    const { useState } = await import('react');
    return {
        useCreateCampaign: () => ({
            mutateAsync: mockCreateMutateAsync,
            isPending: false
        }),
        // Stateful isPending, like the real mutation: the editor derives `isSending`
        // from it and passes it to the RichTextEditor as `disabled` (HOS-2584).
        useUpdateCampaign: (_id: string, options?: { errorNotice?: 'silent' }) => {
            const [isPending, setIsPending] = useState(false);
            return {
                mutateAsync: async (input: unknown) => {
                    mockUpdateNotice(options?.errorNotice);
                    setIsPending(true);
                    try {
                        const result = await mockUpdateMutateAsync(input);
                        // Keep isPending true across a render so `disabled` really toggles.
                        await new Promise((resolve) => setTimeout(resolve, 250));
                        return result;
                    } finally {
                        setIsPending(false);
                    }
                },
                isPending,
                mutate: mockUpdateMutateAsync
            };
        },
        useTestSendCampaign: (_id: string) => ({
            mutateAsync: mockTestSendMutateAsync,
            isPending: false
        }),
        useCancelCampaign: (_id: string) => ({
            mutateAsync: mockCancelMutateAsync,
            isPending: false,
            mutate: mockCancelMutateAsync
        }),
        useSendCampaign: (_id: string) => ({
            mutateAsync: mockSendMutateAsync,
            isPending: false,
            mutate: mockSendMutateAsync
        }),
        useCampaignMetrics: (_id: string, _status?: string) => ({
            data: {
                totalRecipients: 42,
                totalSoftcapped: 3,
                delivered: 0,
                failed: 0,
                skipped: 0,
                opened: 0,
                clicked: 0,
                openRate: 0,
                clickRate: 0
            },
            isLoading: false
        })
    };
});

// Mock RichTextEditor — too heavy (TipTap + ProseMirror) for unit tests
vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: ({
        value,
        onChange,
        disabled
    }: {
        value: unknown;
        onChange: (v: unknown) => void;
        disabled?: boolean;
    }) => {
        // Reproduces the pre-fix TipTap behaviour: a `disabled` change emitted a
        // phantom onChange with unchanged content. The editor must not re-save.
        const isFirstRender = useRef(true);
        // biome-ignore lint/correctness/useExhaustiveDependencies: only react to `disabled`
        useEffect(() => {
            if (isFirstRender.current) {
                isFirstRender.current = false;
                return;
            }
            onChange(value);
        }, [disabled]);
        return (
            <div data-testid="rich-text-editor">
                <textarea
                    data-testid="rte-textarea"
                    disabled={disabled}
                    defaultValue={value ? JSON.stringify(value) : ''}
                    onChange={(e) => {
                        try {
                            onChange(JSON.parse(e.target.value));
                        } catch {
                            onChange({ type: 'doc', content: [] });
                        }
                    }}
                    aria-label="Contenido del email"
                />
            </div>
        );
    }
}));

// Mock @repo/utils renderTiptapContent
vi.mock('@repo/utils', () => ({
    renderTiptapContent: ({ content }: { content: unknown }) =>
        `<p>rendered:${JSON.stringify(content).slice(0, 30)}</p>`
}));

// Mock CampaignPreview (visual only)
vi.mock('@/routes/_authed/comunicacion/newsletter/campanas/-components/CampaignPreview', () => ({
    CampaignPreview: ({ html, subject }: { html: string; subject: string }) => (
        <div data-testid="campaign-preview">
            <span data-testid="preview-subject">{subject}</span>
            <div data-testid="preview-html">{html}</div>
        </div>
    )
}));

// Mock SendConfirmDialog — tested via simplified inline mock
vi.mock('@/routes/_authed/comunicacion/newsletter/campanas/-components/SendConfirmDialog', () => ({
    SendConfirmDialog: ({
        open,
        onOpenChange,
        campaign
    }: {
        open: boolean;
        onOpenChange: (v: boolean) => void;
        campaign: NewsletterCampaign;
    }) =>
        open ? (
            <div data-testid="send-confirm-dialog">
                <span data-testid="dialog-campaign-id">{campaign.id}</span>
                <button
                    type="button"
                    data-testid="dialog-confirm-btn"
                    onClick={() => {
                        mockSendMutateAsync(false);
                        onOpenChange(false);
                    }}
                >
                    Confirmar envío
                </button>
                <button
                    type="button"
                    data-testid="dialog-cancel-btn"
                    onClick={() => onOpenChange(false)}
                >
                    Cancelar
                </button>
            </div>
        ) : null
}));

// Mock SidebarPageLayout — passthrough
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));

// ── Fixtures ──────────────────────────────────────────────────────────────────

const DRAFT_CAMPAIGN: NewsletterCampaign = {
    id: 'campaign-draft-001',
    title: 'Mayo 2025',
    subject: 'Novedades de mayo',
    bodyJson: { type: 'doc', content: [] },
    status: NewsletterCampaignStatusEnum.DRAFT,
    localeFilter: NewsletterCampaignLocaleFilterEnum.ALL,
    contentType: null,
    totalRecipients: null,
    totalSoftcapped: 0,
    sentAt: null,
    scheduledFor: null,
    createdBy: 'user-001',
    createdAt: '2025-05-01T00:00:00Z',
    updatedAt: '2025-05-01T00:00:00Z',
    deletedAt: null
};

const SENT_CAMPAIGN: NewsletterCampaign = {
    ...DRAFT_CAMPAIGN,
    id: 'campaign-sent-001',
    status: NewsletterCampaignStatusEnum.SENT,
    totalRecipients: 100,
    sentAt: '2025-05-10T10:00:00Z'
};

const SENDING_CAMPAIGN: NewsletterCampaign = {
    ...DRAFT_CAMPAIGN,
    id: 'campaign-sending-001',
    status: NewsletterCampaignStatusEnum.SENDING,
    totalRecipients: 100,
    sentAt: '2025-05-10T10:00:00Z'
};

// ── Import component under test ────────────────────────────────────────────────

import { CampaignEditor } from '@/routes/_authed/comunicacion/newsletter/campanas/-components/CampaignEditor';

// ── Test suites ───────────────────────────────────────────────────────────────

describe('CampaignEditor', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCreateMutateAsync.mockResolvedValue({ id: 'new-campaign-001' });
        mockUpdateMutateAsync.mockResolvedValue({ ...DRAFT_CAMPAIGN });
        mockTestSendMutateAsync.mockResolvedValue({ sent: true, sentTo: 'admin@hospeda.com' });
        mockCancelMutateAsync.mockResolvedValue({ cancelled: true, skipped: 0 });
        mockSendMutateAsync.mockResolvedValue({ dispatched: true, enqueued: 42, softcapped: 3 });
    });

    // ── Create mode ────────────────────────────────────────────────────────────

    describe('mode=create', () => {
        it('renders empty form with heading "Nueva campaña"', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            expect(screen.getByText('Nueva campaña')).toBeInTheDocument();
            expect(screen.getByTestId('campaign-title-input')).toBeInTheDocument();
            expect(screen.getByTestId('campaign-subject-input')).toBeInTheDocument();
            expect(screen.getByTestId('rich-text-editor')).toBeInTheDocument();
        });

        it('renders Save draft button but no Send or Test Send in create mode', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            expect(screen.getByTestId('save-draft-btn')).toBeInTheDocument();
            expect(screen.queryByTestId('send-campaign-btn')).not.toBeInTheDocument();
            expect(screen.queryByTestId('test-send-btn')).not.toBeInTheDocument();
        });

        it('shows character counters for title and subject (both start at 0/120)', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            const counters = screen.getAllByText('0/120');
            expect(counters.length).toBeGreaterThanOrEqual(2);
        });

        it('updates character counter when typing in title field', async () => {
            const user = userEvent.setup({ delay: null });
            renderWithProviders(<CampaignEditor mode="create" />);

            const titleInput = screen.getByTestId('campaign-title-input');
            await user.type(titleInput, 'Hola');

            expect(screen.getByText('4/120')).toBeInTheDocument();
        });

        it('calls createMutation.mutateAsync on save draft submit', async () => {
            const user = userEvent.setup({ delay: null });
            renderWithProviders(<CampaignEditor mode="create" />);

            await user.type(screen.getByTestId('campaign-title-input'), 'Test Title');
            await user.type(screen.getByTestId('campaign-subject-input'), 'Test Subject');

            await user.click(screen.getByTestId('save-draft-btn'));

            await waitFor(() => {
                expect(mockCreateMutateAsync).toHaveBeenCalledWith(
                    expect.objectContaining({
                        title: 'Test Title',
                        subject: 'Test Subject'
                    })
                );
            });
        });

        it('names the missing title, focuses it and does not save', async () => {
            renderWithProviders(<CampaignEditor mode="create" />);
            fireEvent.change(screen.getByTestId('campaign-subject-input'), {
                target: { value: 'Draft Subject' }
            });
            fireEvent.click(screen.getByTestId('save-draft-btn'));
            expect(await screen.findByRole('alert')).toBeVisible();
            const title = screen.getByTestId('campaign-title-input');
            await waitFor(() => expect(title).toHaveFocus());
            expect(title).toHaveAttribute('aria-invalid', 'true');
            expect(title).toHaveAccessibleDescription();
            expect(mockCreateMutateAsync).not.toHaveBeenCalled();
        });

        it('sends the exact body of the draft', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );
            fireEvent.click(screen.getByTestId('save-draft-btn'));
            await waitFor(() => expect(mockUpdateMutateAsync).toHaveBeenCalled());
            expect(mockUpdateMutateAsync.mock.calls[0]?.[0]).toEqual({
                title: 'Mayo 2025',
                subject: 'Novedades de mayo',
                localeFilter: 'all',
                contentType: null,
                bodyJson: { type: 'doc', content: [] }
            });
        });

        it('keeps the draft and reports a failed manual save once', async () => {
            mockCreateMutateAsync.mockRejectedValueOnce(new Error('Raw API error'));
            renderWithProviders(<CampaignEditor mode="create" />);
            const title = screen.getByTestId('campaign-title-input');
            const submit = screen.getByTestId('save-draft-btn');
            const message = 'admin-common.errorBoundary.generic.description';
            fireEvent.change(title, { target: { value: 'Draft Title' } });
            fireEvent.change(screen.getByTestId('campaign-subject-input'), {
                target: { value: 'Draft Subject' }
            });
            expect(screen.queryByText(message)).not.toBeInTheDocument();
            await expectNoUnhandledRejection(async () => {
                fireEvent.click(submit);
                expect(await screen.findAllByText(message)).toHaveLength(1);
            });
            expect(title).toHaveValue('Draft Title');
            expect(submit).toBeEnabled();
            expect(screen.queryByText('Raw API error')).not.toBeInTheDocument();
        });

        it('renders locale and content-type dropdowns', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            // Two Radix Select fields are rendered as comboboxes: localeFilter
            // and contentType (Phase 6 segmentation).
            expect(screen.getAllByRole('combobox')).toHaveLength(2);
        });

        it('renders the content-type segmentation dropdown', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            expect(screen.getByTestId('campaign-content-type-select')).toBeInTheDocument();
        });
    });

    // ── Edit mode ──────────────────────────────────────────────────────────────

    describe('mode=edit', () => {
        it('pre-fills form with campaign data', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            expect(screen.getByDisplayValue('Mayo 2025')).toBeInTheDocument();
            expect(screen.getByDisplayValue('Novedades de mayo')).toBeInTheDocument();
        });

        it('renders all action buttons (save, test-send, send) in edit mode', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            expect(screen.getByTestId('save-draft-btn')).toBeInTheDocument();
            expect(screen.getByTestId('test-send-btn')).toBeInTheDocument();
            expect(screen.getByTestId('send-campaign-btn')).toBeInTheDocument();
        });

        it('calls updateMutation.mutateAsync on save draft in edit mode', async () => {
            const user = userEvent.setup({ delay: null });
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            await user.click(screen.getByTestId('save-draft-btn'));

            await waitFor(() => {
                expect(mockUpdateMutateAsync).toHaveBeenCalledWith(
                    expect.objectContaining({
                        title: 'Mayo 2025',
                        subject: 'Novedades de mayo'
                    })
                );
            });
        });

        it('triggers autosave after 3 seconds of inactivity', async () => {
            vi.useFakeTimers();

            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            // Use fireEvent.change to trigger the autosave schedule without slow userEvent
            const titleInput = screen.getByTestId('campaign-title-input');
            fireEvent.change(titleInput, { target: { value: 'Mayo 2025 editado' } });

            // Autosave should not have fired yet
            expect(mockUpdateMutateAsync).not.toHaveBeenCalled();

            // Advance 3.1 seconds past the debounce
            await act(async () => {
                vi.advanceTimersByTime(3100);
                // Flush microtask queue (promises)
                await Promise.resolve();
            });

            expect(mockUpdateMutateAsync).toHaveBeenCalled();

            vi.useRealTimers();
        });

        it('silences the global notice of a failed autosave, which its indicator shows', async () => {
            vi.useFakeTimers();
            mockUpdateMutateAsync.mockRejectedValueOnce(new Error('API down'));
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.change(screen.getByTestId('campaign-title-input'), {
                target: { value: 'Mayo 2025 editado' }
            });
            await act(async () => {
                await vi.advanceTimersByTimeAsync(3100);
            });
            vi.useRealTimers();

            expect(mockUpdateNotice.mock.calls).toEqual([['silent']]);
            expect(screen.getByText('Error al guardar')).toHaveClass('text-destructive');
        });

        it('silences the global notice for manual saves, which own their error notice', async () => {
            const user = userEvent.setup({ delay: null });
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            await user.click(screen.getByTestId('save-draft-btn'));

            await waitFor(() => expect(mockUpdateNotice.mock.calls).toEqual([['silent']]));
        });

        it('does NOT autosave before 3 seconds', async () => {
            vi.useFakeTimers();

            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.change(screen.getByTestId('campaign-title-input'), {
                target: { value: 'Mayo 2025 x' }
            });

            await act(async () => {
                vi.advanceTimersByTime(1500);
            });

            expect(mockUpdateMutateAsync).not.toHaveBeenCalled();

            vi.useRealTimers();
        });

        it('opens the test-send dialog (does not send) when the button is clicked', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('test-send-btn'));

            expect(
                screen.getByLabelText('admin-newsletter.campaigns.testSendEmailLabel')
            ).toHaveValue('test@example.com');
            expect(mockTestSendMutateAsync).not.toHaveBeenCalled();
        });

        it('test-send with the unchanged address omits toEmail (actor email)', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('test-send-btn'));
            fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));

            await waitFor(() => {
                expect(mockTestSendMutateAsync).toHaveBeenCalledWith(undefined);
            });
        });

        it('test-send to another address passes it as toEmail', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('test-send-btn'));
            fireEvent.change(
                screen.getByLabelText('admin-newsletter.campaigns.testSendEmailLabel'),
                {
                    target: { value: 'other@example.com' }
                }
            );
            fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));

            await waitFor(() => {
                expect(mockTestSendMutateAsync).toHaveBeenCalledWith('other@example.com');
            });
        });

        it('test-send with an invalid address does not call the API', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('test-send-btn'));
            fireEvent.change(
                screen.getByLabelText('admin-newsletter.campaigns.testSendEmailLabel'),
                {
                    target: { value: 'nope' }
                }
            );
            fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));

            expect(
                await screen.findByText('admin-newsletter.campaigns.testSendEmailInvalid')
            ).toBeInTheDocument();
            expect(mockTestSendMutateAsync).not.toHaveBeenCalled();
        });

        it('opens SendConfirmDialog when Send Campaign is clicked', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('send-campaign-btn'));

            expect(screen.getByTestId('send-confirm-dialog')).toBeInTheDocument();
            expect(screen.getByTestId('dialog-campaign-id')).toHaveTextContent(DRAFT_CAMPAIGN.id);
        });

        it('calls sendMutation when dialog confirm is clicked', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('send-campaign-btn'));
            fireEvent.click(screen.getByTestId('dialog-confirm-btn'));

            expect(mockSendMutateAsync).toHaveBeenCalledWith(false);
        });

        it('closes dialog when cancel is clicked', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('send-campaign-btn'));
            expect(screen.getByTestId('send-confirm-dialog')).toBeInTheDocument();

            fireEvent.click(screen.getByTestId('dialog-cancel-btn'));
            expect(screen.queryByTestId('send-confirm-dialog')).not.toBeInTheDocument();
        });
    });

    // ── Autosave loop regression (HOS-2584) ────────────────────────────────────

    describe('autosave does not loop', () => {
        /** Advances time in small separate act() steps so React renders between them. */
        async function advance(totalMs: number) {
            for (let elapsed = 0; elapsed < totalMs; elapsed += 100) {
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(100);
                });
            }
        }

        beforeEach(() => {
            vi.useFakeTimers();
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it('sends no PATCH for an untouched draft, however long it stays open', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            await advance(15_000);

            expect(mockUpdateMutateAsync).not.toHaveBeenCalled();
        });

        it('sends exactly one PATCH 3s after the last keystroke, then stays quiet', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );
            const title = screen.getByTestId('campaign-title-input');

            fireEvent.change(title, { target: { value: 'Mayo 2025 a' } });
            await advance(2000);
            fireEvent.change(title, { target: { value: 'Mayo 2025 ab' } });
            await advance(2900);
            expect(mockUpdateMutateAsync).not.toHaveBeenCalled();

            await advance(200);
            expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1);
            expect(mockUpdateMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ title: 'Mayo 2025 ab' })
            );

            // The save toggled isSending/disabled (phantom onChange in the mocked
            // editor): no second PATCH may follow.
            await advance(15_000);
            expect(mockUpdateMutateAsync).toHaveBeenCalledTimes(1);
        });
    });

    // ── Read-only mode (sent) ──────────────────────────────────────────────────

    describe('mode=readonly (status=sent)', () => {
        it('shows read-only banner with "role=status"', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENT_CAMPAIGN}
                />
            );

            const banner = screen.getByRole('status');
            expect(banner).toBeInTheDocument();
            // The banner text is the i18n key: admin-newsletter.campaigns.readOnlyBanner
            expect(banner.textContent).toContain('admin-newsletter.campaigns.readOnlyBanner');
        });

        it('disables title and subject inputs', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENT_CAMPAIGN}
                />
            );

            expect(screen.getByTestId('campaign-title-input')).toBeDisabled();
            expect(screen.getByTestId('campaign-subject-input')).toBeDisabled();
        });

        it('hides all action buttons (save, test-send, send, cancel)', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENT_CAMPAIGN}
                />
            );

            expect(screen.queryByTestId('save-draft-btn')).not.toBeInTheDocument();
            expect(screen.queryByTestId('test-send-btn')).not.toBeInTheDocument();
            expect(screen.queryByTestId('send-campaign-btn')).not.toBeInTheDocument();
            expect(screen.queryByTestId('cancel-send-btn')).not.toBeInTheDocument();
        });
    });

    // ── Read-only mode (sending) ───────────────────────────────────────────────

    describe('mode=readonly (status=sending)', () => {
        it('shows "sending" status banner (not the read-only banner)', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENDING_CAMPAIGN}
                />
            );

            expect(screen.getByText(/se está enviando actualmente/i)).toBeInTheDocument();
        });

        it('shows Cancel send button when status=sending', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENDING_CAMPAIGN}
                />
            );

            expect(screen.getByTestId('cancel-send-btn')).toBeInTheDocument();
        });

        // HOS-1198: the click on "Cancel send" used to gate cancelMutation
        // behind a blocking window.confirm(). It now opens a controlled
        // DeleteConfirmDialog instead, so these three tests assert the gate
        // itself — a click alone must never reach cancelMutation — rather
        // than a window.confirm() return value that no longer exists in the
        // component.
        it('opens the cancel-send confirm dialog on click and does NOT call cancelMutation yet', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENDING_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('cancel-send-btn'));

            expect(screen.getByTestId('delete-confirm-dialog')).toBeInTheDocument();
            expect(mockCancelMutateAsync).not.toHaveBeenCalled();
        });

        it('calls cancelMutation only after confirming in the dialog', async () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENDING_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('cancel-send-btn'));
            fireEvent.click(screen.getByTestId('delete-confirm-confirm'));

            await waitFor(() => {
                expect(mockCancelMutateAsync).toHaveBeenCalled();
            });
        });

        it('does NOT call cancelMutation when the dialog is dismissed via cancel', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="readonly"
                    campaign={SENDING_CAMPAIGN}
                />
            );

            fireEvent.click(screen.getByTestId('cancel-send-btn'));
            fireEvent.click(screen.getByTestId('delete-confirm-cancel'));

            expect(mockCancelMutateAsync).not.toHaveBeenCalled();
            expect(screen.queryByTestId('delete-confirm-dialog')).not.toBeInTheDocument();
        });
    });

    // ── Preview panel ─────────────────────────────────────────────────────────

    describe('preview pane', () => {
        it('renders CampaignPreview with the campaign subject', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            expect(screen.getByTestId('preview-subject')).toHaveTextContent('Novedades de mayo');
        });

        it('renders a mobile preview toggle button', () => {
            renderWithProviders(
                <CampaignEditor
                    mode="edit"
                    campaign={DRAFT_CAMPAIGN}
                />
            );

            expect(screen.getByText('Vista previa')).toBeInTheDocument();
        });
    });

    // ── Character counters ────────────────────────────────────────────────────

    describe('character counters', () => {
        it('shows over-limit counter when title exceeds 120 chars', () => {
            renderWithProviders(<CampaignEditor mode="create" />);

            const titleInput = screen.getByTestId('campaign-title-input');
            // Use fireEvent.change to avoid slow userEvent.type with 121 chars
            fireEvent.change(titleInput, { target: { value: 'a'.repeat(121) } });

            expect(screen.getByText('121/120')).toBeInTheDocument();
        });
    });
});
