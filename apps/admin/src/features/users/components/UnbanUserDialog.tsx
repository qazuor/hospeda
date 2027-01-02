import { PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
    DialogTrigger
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { translateRefusalReason } from '@/lib/errors';
import { formatShortDate } from '@/lib/format-helpers';
import { useUserUnban } from '../hooks/useUserBan';

/** Confirms lifting the current ban without restoring revoked sessions. */
export function UnbanUserDialog({
    userId,
    name,
    reason,
    expiresAt
}: {
    readonly userId: string;
    readonly name: string;
    readonly reason?: unknown;
    readonly expiresAt?: unknown;
}) {
    const { t } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.USER_BLOCK);
    const unban = useUserUnban({ userId });
    const [open, setOpen] = useState(false);
    if (!allowed) return null;
    const expiry = typeof expiresAt === 'string' || expiresAt instanceof Date ? expiresAt : null;

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (unban.isPending) return;
                if (next) unban.reset();
                setOpen(next);
            }}
        >
            <DialogTrigger asChild>
                <Button variant="outline">{t('admin-pages.access.users.unban.action')}</Button>
            </DialogTrigger>
            <DialogContent>
                <DialogTitle>{t('admin-pages.access.users.unban.title', { name })}</DialogTitle>
                <DialogDescription>
                    {t('admin-pages.access.users.unban.description')}
                </DialogDescription>
                {typeof reason === 'string' && reason && (
                    <p>{t('admin-pages.access.users.unban.reason', { reason })}</p>
                )}
                {expiry && (
                    <p>
                        {t('admin-pages.access.users.unban.expiry', {
                            date: formatShortDate({ date: expiry })
                        })}
                    </p>
                )}
                {unban.isError && (
                    <p role="alert">
                        {translateRefusalReason({
                            error: unban.error,
                            t,
                            fallback: t('admin-pages.access.users.unban.failed')
                        })}
                    </p>
                )}
                <Button
                    type="button"
                    disabled={unban.isPending}
                    onClick={() => {
                        unban.mutate(undefined, { onSuccess: () => setOpen(false) });
                    }}
                >
                    {t('admin-pages.access.users.unban.confirm')}
                </Button>
            </DialogContent>
        </Dialog>
    );
}
