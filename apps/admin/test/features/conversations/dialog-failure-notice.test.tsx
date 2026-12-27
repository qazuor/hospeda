/**
 * A conversation dialog stays open when its action fails, because the error is inside it
 * (HOS-3909). Their mutations are declared `errorNotice: 'silent'`: a dialog that closed
 * would leave the failure without any notice.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockDialog } from '@/features/conversations/components/BlockDialog';
import { DeleteDialog } from '@/features/conversations/components/DeleteDialog';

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
    readonly dialog: (onSuccess: () => void) => ReactNode;
}[] = [
    {
        name: 'delete',
        open: 'conversations.actions.deleteConversation',
        confirm: 'admin-entities.actions.delete',
        dialog: (onSuccess) => (
            <DeleteDialog
                conversationId="conv-001"
                onSuccess={onSuccess}
            />
        )
    },
    {
        name: 'block',
        open: 'conversations.actions.block',
        confirm: 'conversations.actions.block',
        dialog: (onSuccess) => (
            <BlockDialog
                conversationId="conv-001"
                onSuccess={onSuccess}
            />
        )
    }
];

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
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: confirm }));
    return client;
}

describe('conversation dialogs when the API fails', () => {
    beforeEach(() => {
        fetchApi.mockReset();
    });

    it.each(CASES)('should keep the $name dialog open with its error', async (entry) => {
        fetchApi.mockRejectedValue(new Error('API down'));
        const onSuccess = vi.fn();

        const client = confirmDialog({ ...entry, dialog: entry.dialog(onSuccess) });

        const message = await screen.findByText('API down');
        expect(screen.getByRole('alertdialog')).toContainElement(message);
        expect(onSuccess).not.toHaveBeenCalled();
        expect(client.getMutationCache().getAll()[0]?.meta).toEqual({ errorNotice: 'silent' });
    });

    it.each(CASES)('should close the $name dialog when the action succeeds', async (entry) => {
        fetchApi.mockResolvedValue({ data: { success: true } });
        const onSuccess = vi.fn();

        confirmDialog({ ...entry, dialog: entry.dialog(onSuccess) });

        await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
});
