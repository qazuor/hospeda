import type { PermissionEnum } from '@repo/schemas';
import { useRef, useState } from 'react';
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
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { translateRefusalReason } from '@/lib/errors';
import {
    type ReputationCollection,
    useDisableExternalReputation
} from '../hooks/useDisableExternalReputation';

/** Confirms a takedown and shows the result without offering a reversal. */
export function DisableExternalReputationButton({
    collection,
    id,
    entityName,
    permission
}: {
    readonly collection: ReputationCollection;
    readonly id: string;
    /** Name of the listing, shown in the confirmation. */
    readonly entityName: string;
    readonly permission: PermissionEnum;
}) {
    const { t } = useTranslations();
    const allowed = useHasPermission(permission);
    const mutation = useDisableExternalReputation({ collection, id });
    const inFlight = useRef(false);
    const [open, setOpen] = useState(false);

    if (!allowed) return null;
    const confirm = async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        try {
            await mutation.mutateAsync();
            setOpen(false);
        } catch {
            // The error is presented in the confirmation, which remains open.
        } finally {
            inFlight.current = false;
        }
    };

    return (
        <div className="space-y-2">
            <AlertDialog
                open={open}
                onOpenChange={(next) => {
                    if (inFlight.current) return;
                    if (next) mutation.reset();
                    setOpen(next);
                }}
            >
                <AlertDialogTrigger asChild>
                    <Button variant="outline">{t('admin-pages.externalReputation.action')}</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-pages.externalReputation.action')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-pages.externalReputation.confirmation')}
                            <span className="mt-2 block font-medium">{entityName}</span>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {mutation.isError && (
                        <p
                            role="alert"
                            className="text-destructive"
                        >
                            {translateRefusalReason({
                                error: mutation.error,
                                t,
                                fallback: t('admin-pages.externalReputation.error')
                            })}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={mutation.isPending}>
                            {t('admin-pages.externalReputation.cancel')}
                        </AlertDialogCancel>
                        <Button
                            variant="destructive"
                            disabled={mutation.isPending}
                            onClick={() => void confirm()}
                        >
                            {t(
                                mutation.isPending
                                    ? 'admin-pages.externalReputation.pending'
                                    : 'admin-pages.externalReputation.confirm'
                            )}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            {mutation.data && (
                <p
                    role="status"
                    className="text-sm"
                >
                    {mutation.data.disabled === 0
                        ? t('admin-pages.externalReputation.none')
                        : t('admin-pages.externalReputation.done', {
                              count: mutation.data.disabled
                          })}
                </p>
            )}
        </div>
    );
}
