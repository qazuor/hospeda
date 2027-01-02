/**
 * BlockDialog component.
 *
 * Shadcn AlertDialog that confirms blocking a conversation.
 * Provides an optional block reason textarea (max 1000 chars).
 * Submits via useUpdateStatusMutation.
 *
 * Uses TanStack Form (project standard for admin forms).
 */

import type { TranslationKey } from '@repo/i18n';
import { useState } from 'react';
import { z } from 'zod';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import { FieldNotice, fieldErrorText, SubmitNotice, useAppForm } from '@/lib/forms';
import { useUpdateStatusMutation } from '../hooks/useUpdateStatusMutation';

/** Props for BlockDialog */
export interface BlockDialogProps {
    /** Guest and listing of the conversation, shown in the confirmation. */
    subject: string;
    /** Conversation ID to block */
    conversationId: string;
    /** Optional callback after block succeeds */
    onSuccess?: () => void;
}

const blockReasonValidator = z.string().max(1000, 'conversations.errors.blockReasonTooLong');

/**
 * Confirmation dialog for blocking a conversation with an optional reason.
 *
 * @param props - BlockDialogProps
 */
export function BlockDialog({ conversationId, subject, onSuccess }: BlockDialogProps) {
    const { t } = useTranslations();
    const [open, setOpen] = useState(false);
    const mutation = useUpdateStatusMutation({ errorNotice: 'silent' });

    const { form, formProps, noticeProps, errors, isSubmitting, clearNotice } = useAppForm({
        schema: z
            .object({ blockReason: blockReasonValidator })
            .transform(({ blockReason }) => ({ blockReason: blockReason.trim() || undefined })),
        defaultValues: { blockReason: '' },
        onSave: async ({ blockReason }) => {
            await mutation.mutateAsync({
                conversationId,
                status: 'BLOCKED',
                blockReason
            });
            setOpen(false);
            onSuccess?.();
        },
        onSaveError: ({ error }) =>
            translateRefusalReason({ error, t, fallback: t('conversations.errors.blockFailed') })
    });
    const pending = isSubmitting || mutation.isPending;
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        isPending: pending,
        onOpenChange: (next) => {
            if (!next) {
                form.reset();
                clearNotice();
            }
            setOpen(next);
        }
    });
    const changeOpen = (next: boolean) => {
        if (!pending) handleOpenChange(next);
    };

    return (
        <AlertDialog
            open={open}
            onOpenChange={changeOpen}
        >
            <AlertDialogTrigger asChild>
                <Button
                    variant="destructive"
                    size="sm"
                >
                    {t('conversations.actions.block')}
                </Button>
            </AlertDialogTrigger>

            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('conversations.actions.block')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('conversations.dialogs.blockDescription')}
                        <span className="mt-2 block font-medium">{subject}</span>
                    </AlertDialogDescription>
                </AlertDialogHeader>

                <form
                    {...formProps}
                    className="flex flex-col gap-2"
                >
                    <form.Field
                        name="blockReason"
                        validators={{
                            onChange: ({ value }) => {
                                const result = blockReasonValidator.safeParse(value);
                                return result.success ? undefined : result.error.issues[0]?.message;
                            }
                        }}
                    >
                        {(field) => {
                            const errorKey = fieldErrorText({ errors: field.state.meta.errors });
                            return (
                                <div className="flex flex-col gap-1">
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Textarea
                                                {...props}
                                                id={field.name}
                                                value={field.state.value}
                                                onBlur={field.handleBlur}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                placeholder={t(
                                                    'conversations.dialogs.blockReasonPlaceholder'
                                                )}
                                                rows={3}
                                                maxLength={1000}
                                                aria-label={t(
                                                    'conversations.dialogs.blockReasonPlaceholder'
                                                )}
                                            />
                                        )}
                                    </FieldNotice>
                                    <span className="text-muted-foreground text-xs">
                                        {field.state.value.length}/1000
                                    </span>
                                    {!errors.blockReason &&
                                        field.state.meta.isTouched &&
                                        errorKey && (
                                            <p className="text-destructive text-xs">
                                                {/* The validator above answers with translation keys. */}
                                                {t(errorKey as TranslationKey)}
                                            </p>
                                        )}
                                </div>
                            );
                        }}
                    </form.Field>

                    <SubmitNotice {...noticeProps} />

                    <AlertDialogFooter>
                        <AlertDialogCancel
                            disabled={pending}
                            type="button"
                        >
                            {t('admin-entities.actions.cancel')}
                        </AlertDialogCancel>
                        <Button
                            type="submit"
                            disabled={pending}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {t('conversations.actions.block')}
                        </Button>
                    </AlertDialogFooter>
                </form>
            </AlertDialogContent>
            {confirmDialog}
        </AlertDialog>
    );
}
