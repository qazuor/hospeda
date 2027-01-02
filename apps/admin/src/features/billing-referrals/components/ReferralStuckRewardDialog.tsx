import type { TranslationKey } from '@repo/i18n';
import { AdminReferralRewardResolveRequestSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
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
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const key = (value: string) => t(value as TranslationKey);
    const base = BASE_KEYS[target?.operation ?? 'mark-applied'];

    const form = useForm({
        defaultValues: { reason: '' },
        onSubmit: async ({ value }) => {
            if (!target) return;
            setErrorMessage(null);
            const parsed = AdminReferralRewardResolveRequestSchema.safeParse({
                reason: value.reason.trim()
            });
            if (!parsed.success) {
                setErrorMessage(key('admin-billing.referrals.stuckReward.reasonRequired'));
                return;
            }
            try {
                await resolve.mutateAsync({
                    rewardId: target.rewardId,
                    operation: target.operation,
                    reason: parsed.data.reason
                });
                const toastKey = TOAST_KEYS[target.operation];
                addToast({
                    title: key(`admin-billing.referrals.toasts.${toastKey}Title`),
                    message: key(`admin-billing.referrals.toasts.${toastKey}Message`),
                    variant: 'success'
                });
                form.reset();
                onOpenChange(false);
            } catch (error) {
                adminLogger.error('[ReferralStuckRewardDialog] Failed to resolve', {
                    target,
                    error
                });
                const rejection = isApiError(error)
                    ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                    : undefined;
                setErrorMessage(referralRejectionLabel({ reason: rejection, t: key }));
            }
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: target !== null,
        isDirty: () => form.state.isDirty,
        onOpenChange: (open) => {
            if (!open) {
                setErrorMessage(null);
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
                    onSubmit={(event) => {
                        event.preventDefault();
                        void form.handleSubmit();
                    }}
                >
                    <form.Field name="reason">
                        {(field) => (
                            <div className="space-y-2">
                                <Label htmlFor="referral-stuck-reason">
                                    {key(`${base}.reasonLabel`)}
                                </Label>
                                <Textarea
                                    id="referral-stuck-reason"
                                    data-testid="referral-stuck-reason"
                                    placeholder={key(`${base}.reasonPlaceholder`)}
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                            </div>
                        )}
                    </form.Field>
                    {errorMessage ? <p role="alert">{errorMessage}</p> : null}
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
                            disabled={resolve.isPending || target === null}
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
