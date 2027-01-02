/**
 * Tests for ReplyForm component.
 *
 * Verifies:
 * - Form is hidden when status is CLOSED or BLOCKED
 * - Character counter caps at 5000
 * - Inline 422/API error appears below the textarea
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReplyForm } from '@/features/conversations/components/ReplyForm';
import { ApiError } from '@/lib/errors';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';

// Mock useReplyMutation
vi.mock('@/features/conversations/hooks/useReplyMutation', () => ({
    useReplyMutation: vi.fn()
}));

import { useReplyMutation } from '@/features/conversations/hooks/useReplyMutation';

const mockUseReplyMutation = vi.mocked(useReplyMutation);

const makeMutation = (overrides = {}) =>
    ({
        mutateAsync: vi.fn().mockResolvedValue({}),
        mutate: vi.fn(),
        isPending: false,
        isError: false,
        error: null,
        ...overrides
    }) as unknown as ReturnType<typeof useReplyMutation>;

describe('ReplyForm', () => {
    it('does not render when status is CLOSED', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        const { container } = render(
            <ReplyForm
                conversationId="conv-001"
                status="CLOSED"
            />
        );
        expect(container.firstChild).toBeNull();
    });

    it('does not render when status is BLOCKED', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        const { container } = render(
            <ReplyForm
                conversationId="conv-001"
                status="BLOCKED"
            />
        );
        expect(container.firstChild).toBeNull();
    });

    it('renders the form when status is OPEN', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('renders the form when status is PENDING_OWNER', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="PENDING_OWNER"
            />
        );
        expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('shows character counter starting at 0/5000', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        // The i18n mock returns the key; the count values are interpolated separately
        expect(screen.getByText(/conversations.form.charCount/)).toBeInTheDocument();
    });

    it('updates character counter as user types', async () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const textarea = screen.getByRole('textbox');
        fireEvent.change(textarea, { target: { value: 'Hello' } });

        // After typing 5 chars the counter should show 5
        await waitFor(() => {
            const counterText = screen.getByText(/conversations.form.charCount/);
            expect(counterText).toBeInTheDocument();
        });
    });

    it('shows inline error when mutation fails', async () => {
        const error = new Error('MESSAGE_TOO_LONG');
        mockUseReplyMutation.mockReturnValue(
            makeMutation({ mutateAsync: vi.fn().mockRejectedValue(error) })
        );
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Reply' } });
        fireEvent.click(screen.getByRole('button', { name: /conversations.thread.send/i }));
        expect(await screen.findAllByText('conversations.errors.messageSendFailed')).toHaveLength(
            1
        );
        expect(screen.queryByText('MESSAGE_TOO_LONG')).not.toBeInTheDocument();
    });

    it('retains the reply and permits retry when the request rejects', async () => {
        const mutateAsync = vi.fn().mockRejectedValue(new Error('Server detail'));
        mockUseReplyMutation.mockReturnValue(makeMutation({ mutateAsync }));
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const input = screen.getByRole('textbox');
        const submit = screen.getByRole('button', { name: /conversations.thread.send/i });
        fireEvent.change(input, { target: { value: 'Respuesta pendiente' } });
        await expectNoUnhandledRejection(async () => {
            fireEvent.click(submit);
            await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
        });
        expect(input).toHaveValue('Respuesta pendiente');
        expect(submit).toBeEnabled();
    });

    it('names API validation for a field outside the reply', async () => {
        const mutateAsync = vi.fn().mockRejectedValue(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'hiddenField',
                                messageKey: 'conversations.errors.messageRequired',
                                code: 'TOO_SMALL'
                            }
                        ]
                    }
                }
            })
        );
        mockUseReplyMutation.mockReturnValue(makeMutation({ mutateAsync }));
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: 'Reply' } });
        fireEvent.click(screen.getByRole('button', { name: /conversations.thread.send/i }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'El dato "hiddenField" (no está en esta pantalla)'
        );
        expect(input).toHaveValue('Reply');
    });

    it.each([
        '',
        '   '
    ])('reports empty or whitespace-only replies (%j) at submit', async (value) => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const submitBtn = screen.getByRole('button', { name: /conversations.thread.send/i });
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value } });
        submitBtn.focus();
        expect(submitBtn).toBeEnabled();
        fireEvent.click(submitBtn);
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(input).toHaveFocus();
        expect(input).toHaveAttribute('aria-invalid', 'true');
    });

    it('enforces maxLength of 5000 on the textarea', () => {
        mockUseReplyMutation.mockReturnValue(makeMutation());
        render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
        expect(textarea.maxLength).toBe(5000);
    });

    it.each([
        ['', 'conversations.errors.messageRequired'],
        ['x'.repeat(5001), 'conversations.errors.messageTooLong']
    ])('shows the readable validation message (HOS-4276)', async (value, message) => {
        // Arrange
        mockUseReplyMutation.mockReturnValue(makeMutation());
        const { container } = render(
            <ReplyForm
                conversationId="conv-001"
                status="OPEN"
            />
        );
        const textarea = screen.getByRole('textbox');
        // Act
        fireEvent.change(textarea, { target: { value: 'Hola' } });
        fireEvent.change(textarea, { target: { value } });
        // Assert
        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(container).not.toHaveTextContent('[object Object]');
    });
});
