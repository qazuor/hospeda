import type { TranslationKey } from '@repo/i18n';
import {
    AdminReferralRewardVoidRequestSchema,
    AdminReferralVoidRequestSchema
} from '@repo/schemas';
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
import { useVoidReferralMutation, useVoidReferralRewardMutation } from '../hooks/useReferrals';
import { referralRejectionLabel } from '../referral-labels';

/** What the dialog is voiding. */
export type ReferralVoidTarget = {
    readonly referrerEmail?: string | null;
    readonly refereeEmail?: string | null;
} & (
    | { readonly kind: 'referral'; readonly id: string }
    | { readonly kind: 'reward'; readonly id: string }
);

/**
 * Confirmation dialog that voids a referral (note required) or a pending reward
 * (note optional). The note travels to the API audit log.
 */
export function ReferralVoidDialog({
    target,
    onOpenChange
}: {
    readonly target: ReferralVoidTarget | null;
    readonly onOpenChange: (open: boolean) => void;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const voidReferral = useVoidReferralMutation();
    const voidReward = useVoidReferralRewardMutation();
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const key = (value: string) => t(value as TranslationKey);
    const isReferral = target?.kind !== 'reward';
    const base = isReferral
        ? 'admin-billing.referrals.voidReferral'
        : 'admin-billing.referrals.voidReward';

    const form = useForm({
        defaultValues: { reason: '' },
        onSubmit: async ({ value }) => {
            if (!target) return;
            setErrorMessage(null);
            const parsed = (
                target.kind === 'referral'
                    ? AdminReferralVoidRequestSchema
                    : AdminReferralRewardVoidRequestSchema
            ).safeParse({ reason: value.reason.trim() || undefined });
            if (!parsed.success) {
                setErrorMessage(key('admin-billing.referrals.voidReferral.reasonRequired'));
                return;
            }
            const reason = parsed.data.reason;
            try {
                if (target.kind === 'referral') {
                    await voidReferral.mutateAsync({
                        referralId: target.id,
                        reason: reason as string
                    });
                } else {
                    await voidReward.mutateAsync({ rewardId: target.id, reason });
                }
                const toastKey = target.kind === 'referral' ? 'referralVoided' : 'rewardVoided';
                addToast({
                    title: key(`admin-billing.referrals.toasts.${toastKey}Title`),
                    message: key(`admin-billing.referrals.toasts.${toastKey}Message`),
                    variant: 'success'
                });
                form.reset();
                onOpenChange(false);
            } catch (error) {
                adminLogger.error('[ReferralVoidDialog] Failed to void', { target, error });
                const rejection = isApiError(error)
                    ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                    : undefined;
                setErrorMessage(referralRejectionLabel({ reason: rejection, t: key }));
            }
        }
    });

    const pending = voidReferral.isPending || voidReward.isPending;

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
            <DialogContent data-testid="referral-void-dialog">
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
                                <Label htmlFor="referral-void-reason">
                                    {key(`${base}.reasonLabel`)}
                                </Label>
                                <Textarea
                                    id="referral-void-reason"
                                    data-testid="referral-void-reason"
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
                            data-testid="referral-void-confirm"
                            disabled={pending || target === null}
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
