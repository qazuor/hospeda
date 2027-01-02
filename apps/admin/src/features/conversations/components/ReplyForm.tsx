/**
 * ReplyForm component for owner replies in a conversation thread.
 *
 * Hidden when conversation status is CLOSED or BLOCKED.
 * Shows a character counter (0/5000).
 * Displays inline 422/error messages from useReplyMutation.
 *
 * Uses TanStack Form (project standard for admin forms).
 */

import type { TranslationKey } from '@repo/i18n';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import { FieldNotice, fieldErrorText, SubmitNotice, useAppForm } from '@/lib/forms';
import { useReplyMutation } from '../hooks/useReplyMutation';
import type { ConversationStatus } from '../types';

/** Props for the ReplyForm component */
export interface ReplyFormProps {
    /** ID of the conversation to reply to */
    conversationId: string;
    /** Current conversation status — form is hidden for CLOSED/BLOCKED */
    status: ConversationStatus;
}

const MAX_LENGTH = 5000;

const bodyValidator = z
    .string()
    .min(1, 'conversations.errors.messageRequired')
    .max(MAX_LENGTH, 'conversations.errors.messageTooLong')
    .refine((body) => body.trim().length > 0, 'conversations.errors.messageRequired');

/**
 * Form for submitting an owner reply. Hidden when status is CLOSED or BLOCKED.
 *
 * @param props - ReplyFormProps
 */
export function ReplyForm({ conversationId, status }: ReplyFormProps) {
    const { t } = useTranslations();
    const mutation = useReplyMutation();

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z.object({ body: bodyValidator }),
        defaultValues: { body: '' },
        onSave: async ({ body }) => {
            await mutation.mutateAsync({ conversationId, body });
        },
        onSaveError: ({ error }) =>
            translateRefusalReason({
                error,
                t,
                fallback: t('conversations.errors.messageSendFailed')
            })
    });

    // Hide form when conversation cannot receive messages
    if (status === 'CLOSED' || status === 'BLOCKED') {
        return null;
    }

    return (
        <form
            {...formProps}
            className="flex flex-col gap-2"
        >
            <form.Field
                name="body"
                validators={{
                    onChange: ({ value }) => {
                        const result = bodyValidator.safeParse(value);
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
                                        placeholder={t('conversations.thread.replyPlaceholder')}
                                        rows={3}
                                        maxLength={MAX_LENGTH}
                                        disabled={mutation.isPending}
                                        aria-label={t('conversations.thread.replyPlaceholder')}
                                    />
                                )}
                            </FieldNotice>

                            <SubmitNotice {...noticeProps} />
                            {/* Character counter */}
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground text-xs">
                                    {t('conversations.form.charCount', {
                                        current: String(field.state.value.length),
                                        max: String(MAX_LENGTH)
                                    })}
                                </span>

                                <Button
                                    type="submit"
                                    size="sm"
                                    disabled={isSubmitting || mutation.isPending}
                                >
                                    {t('conversations.thread.send')}
                                </Button>
                            </div>

                            {/* Field validation error */}
                            {!errors.body && field.state.meta.isTouched && errorKey && (
                                <p className="text-destructive text-xs">
                                    {/* The validator above answers with translation keys. */}
                                    {t(errorKey as TranslationKey)}
                                </p>
                            )}
                        </div>
                    );
                }}
            </form.Field>
        </form>
    );
}
