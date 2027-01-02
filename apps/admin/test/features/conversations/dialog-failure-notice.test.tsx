/**
 * A conversation dialog stays open when its action fails, because the error is inside it
 * (HOS-3909). Their mutations are declared `errorNotice: 'silent'`: a dialog that closed
 * would leave the failure without any notice.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockDialog } from '@/features/conversations/components/BlockDialog';
import { DeleteDialog } from '@/features/conversations/components/DeleteDialog';
import { ApiError } from '@/lib/errors';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useHasPermission: () => true
}));

const CASES: readonly {
    readonly name: string;
    readonly open: string;
    readonly confirm: string;
    readonly failure: string;
    readonly dialog: (onSuccess: () => void) => ReactNode;
}[] = [
    {
        name: 'delete',
        open: 'conversations.actions.deleteConversation',
        confirm: 'admin-entities.actions.delete',
        failure: 'conversations.errors.deleteFailed',
        dialog: (onSuccess) => (
            <DeleteDialog
                subject="Juan · Cabaña Pepe"
                conversationId="conv-001"
                onSuccess={onSuccess}
            />
        )
    },
    {
        name: 'block',
        open: 'conversations.actions.block',
        confirm: 'conversations.actions.block',
        failure: 'conversations.errors.blockFailed',
        dialog: (onSuccess) => (
            <BlockDialog
                subject="Juan · Cabaña Pepe"
                conversationId="conv-001"
                onSuccess={onSuccess}
            />
        )
    }
];

const API_MESSAGE = 'Permission denied: CONVERSATION_DELETE_ANY required';

/** A refusal as the API answers it, with its text in English. */
const refusal = () =>
    new ApiError(API_MESSAGE, {
        status: 403,
        body: { success: false, error: { code: 'FORBIDDEN', message: API_MESSAGE } }
    });

/** Opens the dialog, confirms it and returns the query client that ran the mutation. */
function confirmDialog({
    dialog,
    open,
    confirm
}: {
    readonly dialog: ReactNode;
    readonly open: string;
    readonly confirm: string;
}): QueryClient {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}>{dialog}</QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: open }));
    const scope = within(screen.getByRole('alertdialog'));
    const reason = scope.queryByRole('textbox');
    if (reason) fireEvent.change(reason, { target: { value: 'Motivo pendiente' } });
    fireEvent.click(scope.getByRole('button', { name: confirm }));
    return client;
}

describe('conversation dialogs when the API fails', () => {
    beforeEach(() => {
        fetchApi.mockReset();
    });

    it.each(CASES)('should keep the $name dialog open with its translated error', async (entry) => {
        fetchApi.mockRejectedValue(refusal());
        const onSuccess = vi.fn();

        await expectNoUnhandledRejection(async () => {
            expect(screen.queryByText(entry.failure)).not.toBeInTheDocument();
            const client = confirmDialog({ ...entry, dialog: entry.dialog(onSuccess) });
            expect(await screen.findAllByText(entry.failure)).toHaveLength(1);
            expect(client.getMutationCache().getAll()[0]?.meta).toEqual({ errorNotice: 'silent' });
        });

        const message = await screen.findByText(entry.failure);
        expect(screen.getByRole('alertdialog')).toContainElement(message);
        expect(screen.queryByText(/Permission denied/)).not.toBeInTheDocument();
        expect(onSuccess).not.toHaveBeenCalled();
        const dialog = within(screen.getByRole('alertdialog'));
        expect(dialog.getByRole('button', { name: entry.confirm })).toBeEnabled();
        if (entry.name === 'block')
            expect(dialog.getByRole('textbox')).toHaveValue('Motivo pendiente');
    });

    it.each(CASES)('should close the $name dialog when the action succeeds', async (entry) => {
        fetchApi.mockResolvedValue({ data: { success: true } });
        const onSuccess = vi.fn();

        confirmDialog({ ...entry, dialog: entry.dialog(onSuccess) });

        await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        if (entry.name === 'block') {
            fireEvent.click(screen.getByRole('button', { name: entry.open }));
            expect(within(screen.getByRole('alertdialog')).getByRole('textbox')).toHaveValue('');
        }
    });

    it.each(CASES)('should not close the $name dialog while the request runs', async (entry) => {
        let fail: (error: Error) => void = () => undefined;
        fetchApi.mockReturnValue(
            new Promise((_resolve, reject) => {
                fail = reject;
            })
        );
        confirmDialog({ ...entry, dialog: entry.dialog(vi.fn()) });
        const cancel = screen.getByRole('button', { name: 'admin-entities.actions.cancel' });
        await waitFor(() => expect(cancel).toBeDisabled());

        fireEvent.click(cancel);
        fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();

        fail(refusal());
        expect(await screen.findByText(entry.failure)).toBeInTheDocument();
        expect(cancel).toBeEnabled();
        fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
        if (entry.name === 'block') {
            fireEvent.click(
                await screen.findByRole('button', { name: 'admin-common.unsavedChanges.leave' })
            );
        }
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    });

    it.each(CASES)('should send one request when $name is clicked twice', async (entry) => {
        let finish: (value: unknown) => void = () => undefined;
        fetchApi.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const onSuccess = vi.fn();
        confirmDialog({ ...entry, dialog: entry.dialog(onSuccess) });
        // «Cancel» turns off with the same render that knows about the request.
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'admin-entities.actions.cancel' })
            ).toBeDisabled()
        );

        const confirm = within(screen.getByRole('alertdialog')).getByRole('button', {
            name: entry.confirm
        });
        expect(confirm).toBeDisabled();
        fireEvent.click(confirm);
        // The form validates before it submits: a second request would start a moment later.
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        finish({ data: { success: true } });

        await waitFor(() => expect(onSuccess).toHaveBeenCalled());
        expect(fetchApi).toHaveBeenCalledOnce();
    });
});

describe('conversation dialogs name whom they act on', () => {
    it.each(CASES)('$name', ({ open, dialog }) => {
        render(
            <QueryClientProvider client={new QueryClient()}>{dialog(vi.fn())}</QueryClientProvider>
        );
        fireEvent.click(screen.getByRole('button', { name: open }));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Juan · Cabaña Pepe');
    });
});
