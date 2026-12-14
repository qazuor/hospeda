/**
 * @file InternalAccountCard.tsx
 * The admin control of the internal test account flag (HOS-3026).
 *
 * An internal account is a test account the team uses for smokes in production.
 * While it is marked, nothing it owns reaches the outbound integrations (CRM)
 * and the panel's aggregate metrics leave it out. Its payments and refunds stay
 * on record. The flag is always set by hand here: nothing infers it.
 *
 * Gated by `MANAGE_USERS` (a permission, never a role), the same permission the
 * route requires.
 */

import { PermissionEnum } from '@repo/schemas';
import { useId } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { adminLogger } from '@/utils/logger';
import { useSetInternalAccountMutation } from '../hooks/useInternalAccount';

/** Props for {@link InternalAccountCard}. RO-RO pattern. */
export interface InternalAccountCardProps {
    /** UUID of the account. */
    readonly userId: string;
    /** The stored flag, as read from the user detail. */
    readonly isInternalAccount: boolean;
}

/**
 * Renders the internal-account switch with its explanation. Disabled while the
 * change is in flight; the state shown is always the server's.
 *
 * @param props - The account id and its stored flag.
 */
export function InternalAccountCard({ userId, isInternalAccount }: InternalAccountCardProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const mutation = useSetInternalAccountMutation({ userId });
    const switchId = useId();
    const descriptionId = useId();

    const handleToggle = (internal: boolean) => {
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
                        message: t('admin-pages.access.users.internalAccount.error')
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
                        onCheckedChange={handleToggle}
                    />
                </div>
            </section>
        </PermissionGate>
    );
}
