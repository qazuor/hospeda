/**
 * @file InternalAccountCard.tsx
 * The admin control of the internal test account flag (HOS-3026).
 *
 * An internal account is a test account the team uses for smokes in production.
 * While it is marked, nothing it owns reaches the outbound integrations (CRM)
 * and the panel's aggregate metrics leave it out. Its payments and refunds stay
 * on record. The flag is always set by hand here: nothing infers it.
 *
 * Both directions ask for confirmation in an in-page dialog that states the
 * consequence. Unmarking reactivates sending to the CRM but does NOT resend what
 * was skipped while the account was marked; recovering that takes an explicit
 * integration backfill restricted to the account's rows.
 *
 * Gated by `MANAGE_USERS` (a permission, never a role), the same permission the
 * route requires.
 */

import { PermissionEnum } from '@repo/schemas';
import { useId, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';
import { useSetInternalAccountMutation } from '../hooks/useInternalAccount';

/** Props for {@link InternalAccountCard}. RO-RO pattern. */
export interface InternalAccountCardProps {
    /** UUID of the account. */
    readonly userId: string;
    /** Name of the account, shown in the confirmation. */
    readonly userName: string;
    /** The stored flag, as read from the user detail. */
    readonly isInternalAccount: boolean;
}

/**
 * Renders the internal-account switch with its explanation. Toggling opens a
 * confirmation dialog; only confirming sends the change. Disabled while the
 * change is in flight; the state shown is always the server's.
 *
 * @param props - The account id and its stored flag.
 */
export function InternalAccountCard({
    userId,
    userName,
    isInternalAccount
}: InternalAccountCardProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const mutation = useSetInternalAccountMutation({ userId });
    const switchId = useId();
    const descriptionId = useId();
    // The state the admin asked for, awaiting confirmation. null = no dialog.
    const [pending, setPending] = useState<boolean | null>(null);

    const handleConfirm = () => {
        if (pending === null) return;
        const internal = pending;
        setPending(null);
        mutation.mutate(
            { internal },
            {
                onSuccess: () => {
                    addToast({
                        variant: 'success',
                        message: t(
                            internal
                                ? 'admin-pages.access.users.internalAccount.markedSuccess'
                                : 'admin-pages.access.users.internalAccount.unmarkedSuccess'
                        )
                    });
                },
                onError: (error) => {
                    adminLogger.error('[InternalAccountCard] Failed to set the flag', {
                        userId,
                        error
                    });
                    addToast({
                        variant: 'error',
                        message: translateRefusalReason({
                            error,
                            t,
                            fallback: t('admin-pages.access.users.internalAccount.error')
                        })
                    });
                }
            }
        );
    };

    return (
        <PermissionGate permissions={[PermissionEnum.MANAGE_USERS]}>
            <section
                aria-labelledby={`${switchId}-title`}
                className="mt-6 flex items-start justify-between gap-4 rounded-lg border border-border bg-muted/30 p-4"
                data-testid="internal-account-card"
            >
                <div className="space-y-1">
                    <h3
                        id={`${switchId}-title`}
                        className="font-medium text-sm"
                    >
                        {t('admin-pages.access.users.internalAccount.title')}
                    </h3>
                    <p
                        id={descriptionId}
                        className="text-muted-foreground text-sm"
                    >
                        {t('admin-pages.access.users.internalAccount.description')}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Label
                        htmlFor={switchId}
                        className="text-sm"
                    >
                        {t('admin-pages.access.users.internalAccount.toggleLabel')}
                    </Label>
                    <Switch
                        id={switchId}
                        aria-describedby={descriptionId}
                        checked={isInternalAccount}
                        disabled={mutation.isPending}
                        onCheckedChange={(checked) => setPending(checked)}
                    />
                </div>
            </section>
            <AlertDialog
                open={pending !== null}
                onOpenChange={(open) => {
                    if (!open) setPending(null);
                }}
            >
                <AlertDialogContent data-testid="internal-account-confirm-dialog">
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t(
                                pending
                                    ? 'admin-pages.access.users.internalAccount.confirmMarkTitle'
                                    : 'admin-pages.access.users.internalAccount.confirmUnmarkTitle'
                            )}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t(
                                pending
                                    ? 'admin-pages.access.users.internalAccount.confirmMarkBody'
                                    : 'admin-pages.access.users.internalAccount.confirmUnmarkBody'
                            )}
                            <span className="mt-2 block font-medium">{userName}</span>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel data-testid="internal-account-confirm-cancel">
                            {t('admin-pages.access.users.internalAccount.cancel')}
                        </AlertDialogCancel>
                        <Button
                            type="button"
                            onClick={handleConfirm}
                            data-testid="internal-account-confirm"
                        >
                            {t(
                                pending
                                    ? 'admin-pages.access.users.internalAccount.confirmMarkConfirm'
                                    : 'admin-pages.access.users.internalAccount.confirmUnmarkConfirm'
                            )}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </PermissionGate>
    );
}
