import { PermissionEnum, USER_BAN_REASON_MAX_LENGTH, UserBanInputSchema } from '@repo/schemas';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
    DialogTrigger
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { readApiRefusal, translateRefusalReason } from '@/lib/errors';
import { useUserBan } from '../hooks/useUserBan';
import { banExpiry } from '../utils/ban-expiry';

/** Confirmation and feedback for banning a different account. */
export function BanUserDialog({
    userId,
    name,
    disabled
}: {
    readonly userId: string;
    readonly name: string;
    readonly disabled: boolean;
}) {
    const { t, tPlural } = useTranslations();
    const { user } = useAuthContext();
    const allowed =
        useHasPermission(PermissionEnum.USER_BLOCK) && Boolean(user && user.id !== userId);
    const ban = useUserBan({ userId });
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState('');
    const [expiry, setExpiry] = useState('');
    const [submitted, setSubmitted] = useState(false);
    const [failure, setFailure] = useState('');
    const [revoked, setRevoked] = useState<number>();
    const reasonId = useId();
    const expiryId = useId();
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => !ban.isPending && (reason !== '' || expiry !== ''),
        onOpenChange: (next) => {
            if (ban.isPending) return;
            if (next) {
                setReason('');
                setExpiry('');
                setSubmitted(false);
                setFailure('');
            }
            setOpen(next);
        }
    });
    if (!allowed) return null;

    const expiresAt = banExpiry({ value: expiry });
    const input = UserBanInputSchema.safeParse(
        expiresAt === undefined ? { reason } : { reason, expiresAt }
    );
    const reasonError =
        submitted &&
        !input.success &&
        input.error.issues.some((issue) => issue.path[0] === 'reason');
    const expiryError =
        submitted &&
        !input.success &&
        input.error.issues.some((issue) => issue.path[0] === 'expiresAt');

    async function submit() {
        setSubmitted(true);
        setFailure('');
        if (!input.success || ban.isPending) return;
        try {
            const result = await ban.mutateAsync(input.data);
            setRevoked(result.revokedSessionCount);
            setOpen(false);
        } catch (error) {
            const refusal = readApiRefusal(error)?.reason;
            setFailure(
                refusal === 'CANNOT_BAN_SELF'
                    ? t('admin-pages.access.users.ban.self')
                    : refusal === 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'
                      ? t('admin-pages.access.users.ban.protected')
                      : translateRefusalReason({
                            error,
                            t,
                            fallback: t('admin-pages.access.users.ban.failed')
                        })
            );
        }
    }

    return (
        <>
            {revoked === undefined ? null : (
                <span role="status">
                    {tPlural('admin-pages.access.users.ban.success', revoked)}
                </span>
            )}
            {!disabled || open ? (
                <Dialog
                    open={open}
                    onOpenChange={handleOpenChange}
                >
                    <DialogTrigger asChild>
                        <Button variant="destructive">
                            {t('admin-pages.access.users.ban.action')}
                        </Button>
                    </DialogTrigger>
                    <DialogContent>
                        <DialogTitle>
                            {t('admin-pages.access.users.ban.title', { name })}
                        </DialogTitle>
                        <DialogDescription>
                            {t('admin-pages.access.users.ban.description')}
                        </DialogDescription>
                        <form
                            className="space-y-3"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void submit();
                            }}
                        >
                            <label
                                className="block"
                                htmlFor={reasonId}
                            >
                                {t('admin-pages.access.users.ban.reason')}
                                <Textarea
                                    id={reasonId}
                                    value={reason}
                                    maxLength={USER_BAN_REASON_MAX_LENGTH}
                                    disabled={ban.isPending}
                                    aria-invalid={reasonError}
                                    onChange={(event) => setReason(event.currentTarget.value)}
                                />
                            </label>
                            {reasonError ? (
                                <p role="alert">{t('admin-pages.access.users.ban.reasonError')}</p>
                            ) : null}
                            <label
                                className="block"
                                htmlFor={expiryId}
                            >
                                {t('admin-pages.access.users.ban.expiry')}
                                <Input
                                    id={expiryId}
                                    type="datetime-local"
                                    value={expiry}
                                    disabled={ban.isPending}
                                    aria-invalid={expiryError}
                                    onChange={(event) => setExpiry(event.currentTarget.value)}
                                />
                            </label>
                            {expiryError ? (
                                <p role="alert">{t('admin-pages.access.users.ban.expiryError')}</p>
                            ) : null}
                            {failure ? <p role="alert">{failure}</p> : null}
                            <Button
                                type="submit"
                                variant="destructive"
                                disabled={ban.isPending}
                            >
                                {t('admin-pages.access.users.ban.confirm')}
                            </Button>
                        </form>
                    </DialogContent>
                    {confirmDialog}
                </Dialog>
            ) : null}
        </>
    );
}
