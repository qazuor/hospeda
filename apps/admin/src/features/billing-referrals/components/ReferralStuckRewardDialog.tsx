import type { TranslationKey } from '@repo/i18n';
import { AdminReferralRewardResolveRequestSchema } from '@repo/schemas';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/ToastProvider';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { adminLogger } from '@/utils/logger';
import {
    type StuckReferralRewardOperation,
    useResolveStuckReferralRewardMutation
} from '../hooks/useReferrals';
import { referralRejectionLabel } from '../referral-labels';

/** The stuck reward and the action the dialog confirms. */
export type ReferralStuckRewardTarget = {
    readonly rewardId: string;
    readonly referrerEmail?: string | null;
    readonly refereeEmail?: string | null;
    readonly operation: StuckReferralRewardOperation;
};

const BASE_KEYS: Readonly<Record<StuckReferralRewardOperation, string>> = {
    'mark-applied': 'admin-billing.referrals.markApplied',
    retry: 'admin-billing.referrals.retryReward'
};

const TOAST_KEYS: Readonly<Record<StuckReferralRewardOperation, string>> = {
    'mark-applied': 'rewardMarkedApplied',
    retry: 'rewardRetried'
};

const stuckRewardFormSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .refine(
                (reason) =>
                    AdminReferralRewardResolveRequestSchema.shape.reason.safeParse(reason).success,
                'admin-billing.referrals.stuckReward.reasonRequired'
            )
    })
    .pipe(AdminReferralRewardResolveRequestSchema);

/**
 * Confirmation dialog of the two actions on a stuck reward (HOS-3105): "mark
 * applied" (the operator verified the provider) and "retry". Both require a
 * reason, which travels to the API audit log.
 */
export function ReferralStuckRewardDialog({
    target,
    onOpenChange
}: {
    readonly target: ReferralStuckRewardTarget | null;
    readonly onOpenChange: (open: boolean) => void;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const resolve = useResolveStuckReferralRewardMutation();
    const key = (value: string) => t(value as TranslationKey);
    const base = BASE_KEYS[target?.operation ?? 'mark-applied'];

    const { form, formProps, noticeProps, errors, isSubmitting, clearNotice } = useAppForm({
        schema: stuckRewardFormSchema,
        defaultValues: { reason: '' },
        onSave: async ({ reason }) => {
            if (!target) return;
            await resolve.mutateAsync({
                rewardId: target.rewardId,
                operation: target.operation,
                reason
            });
            const toastKey = TOAST_KEYS[target.operation];
            addToast({
                title: key(`admin-billing.referrals.toasts.${toastKey}Title`),
                message: key(`admin-billing.referrals.toasts.${toastKey}Message`),
                variant: 'success'
            });
            onOpenChange(false);
        },
        onSaveError: ({ error }) => {
            adminLogger.error('[ReferralStuckRewardDialog] Failed to resolve', {
                target,
                error
            });
            const rejection = isApiError(error)
                ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                : undefined;
            return referralRejectionLabel({ reason: rejection, t: key });
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: target !== null,
        isDirty: () => form.state.isDirty,
        isPending: isSubmitting || resolve.isPending,
        onOpenChange: (open) => {
            if (!open) {
                clearNotice();
                form.reset();
            }
            onOpenChange(open);
        }
    });

    return (
        <Dialog
            open={target !== null}
            onOpenChange={handleOpenChange}
        >
            <DialogContent data-testid="referral-stuck-dialog">
                <DialogHeader>
                    <DialogTitle>{key(`${base}.title`)}</DialogTitle>
                    <DialogDescription>
                        {key(`${base}.description`)}
                        <br />
                        {key('admin-billing.referrals.columns.referrer')}:{' '}
                        {target?.referrerEmail ?? key('admin-billing.referrals.personUnavailable')}{' '}
                        · {key('admin-billing.referrals.columns.referee')}:{' '}
                        {target?.refereeEmail ?? key('admin-billing.referrals.personUnavailable')}
                    </DialogDescription>
                </DialogHeader>
                <form
                    className="space-y-4"
                    {...formProps}
                >
                    <form.Field name="reason">
                        {(field) => (
                            <div className="space-y-2">
                                <Label htmlFor="referral-stuck-reason">
                                    {key(`${base}.reasonLabel`)}
                                </Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Textarea
                                            {...props}
                                            id="referral-stuck-reason"
                                            data-testid="referral-stuck-reason"
                                            placeholder={key(`${base}.reasonPlaceholder`)}
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                        />
                                    )}
                                </FieldNotice>
                            </div>
                        )}
                    </form.Field>
                    <SubmitNotice {...noticeProps} />
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                        >
                            {key('admin-billing.referrals.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            data-testid="referral-stuck-confirm"
                            disabled={isSubmitting || resolve.isPending || target === null}
                        >
                            {key(`${base}.confirm`)}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
