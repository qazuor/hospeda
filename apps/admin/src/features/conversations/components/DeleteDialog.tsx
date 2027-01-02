/**
 * DeleteDialog component.
 *
 * Shadcn AlertDialog for soft-deleting a conversation.
 * Only rendered when the current actor has CONVERSATION_DELETE_ANY permission.
 * Navigates to /pendientes/consultas after successful deletion.
 */

import { PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { translateRefusalReason } from '@/lib/errors';
import { useDeleteConversationMutation } from '../hooks/useDeleteConversationMutation';

/** Props for DeleteDialog */
export interface DeleteDialogProps {
    /** Conversation ID to delete */
    conversationId: string;
    /** Guest and listing of the conversation, shown in the confirmation. */
    subject: string;
    /** Callback after successful deletion (e.g., navigate away) */
    onSuccess?: () => void;
}

/**
 * Confirmation dialog for hard-soft-deleting a conversation.
 * Only renders when the user has CONVERSATION_DELETE_ANY permission.
 *
 * @param props - DeleteDialogProps
 */
export function DeleteDialog({ conversationId, subject, onSuccess }: DeleteDialogProps) {
    const { t } = useTranslations();
    const canDelete = useHasPermission(PermissionEnum.CONVERSATION_DELETE_ANY);
    const [open, setOpen] = useState(false);
    const mutation = useDeleteConversationMutation();

    // Do not render at all without the delete permission
    if (!canDelete) return null;

    const handleConfirm = async () => {
        try {
            await mutation.mutateAsync(conversationId);
        } catch {
            // The dialog stays open and shows `mutation.error`.
            return;
        }
        setOpen(false);
        onSuccess?.();
    };

    return (
        <AlertDialog
            open={open}
            onOpenChange={(next) => {
                // Closed mid-request, a later failure would have nowhere to show.
                if (!mutation.isPending) setOpen(next);
            }}
        >
            <AlertDialogTrigger asChild>
                <Button
                    variant="destructive"
                    size="sm"
                >
                    {t('conversations.actions.deleteConversation')}
                </Button>
            </AlertDialogTrigger>

            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        {t('conversations.actions.deleteConversation')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('conversations.dialogs.deleteDescription')}
                        <span className="mt-2 block font-medium">{subject}</span>
                    </AlertDialogDescription>
                </AlertDialogHeader>

                {mutation.isError && (
                    <p className="text-destructive text-sm">
                        {translateRefusalReason({
                            error: mutation.error,
                            t,
                            fallback: t('conversations.errors.deleteFailed')
                        })}
                    </p>
                )}

                <AlertDialogFooter>
                    <AlertDialogCancel disabled={mutation.isPending}>
                        {t('admin-entities.actions.cancel')}
                    </AlertDialogCancel>
                    <AlertDialogAction
                        onClick={(event) => {
                            // The action closes the dialog by default, and would hide the error.
                            event.preventDefault();
                            void handleConfirm();
                        }}
                        disabled={mutation.isPending}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                        {t('admin-entities.actions.delete')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
