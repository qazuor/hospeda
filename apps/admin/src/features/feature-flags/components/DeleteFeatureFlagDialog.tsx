import {
    type FeatureFlagAdmin,
    FeatureFlagDeleteResponseSchema,
    getFeatureFlagDefinition
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';
import { translateRefusalReason } from '@/lib/errors';

/** Confirms deletion and explains the fallback after the row is gone. */
export function DeleteFeatureFlagDialog({
    flag,
    onClose,
    onDeleted
}: {
    readonly flag: FeatureFlagAdmin;
    readonly onClose: () => void;
    readonly onDeleted: () => void;
}) {
    const { t } = useTranslations();
    const client = useQueryClient();
    const definition = getFeatureFlagDefinition({ key: flag.key });
    const remove = useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: () =>
            fetchApi({
                path: `/api/v1/admin/feature-flags/${flag.id}`,
                method: 'DELETE',
                schema: FeatureFlagDeleteResponseSchema
            }),
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: ['feature-flags'] });
            void client.invalidateQueries({
                queryKey: ['feature-flag', flag.id],
                refetchType: 'none'
            });
            onDeleted();
        }
    });

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !remove.isPending) onClose();
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {t('admin-pages.featureFlags.delete.title', { name: flag.key })}
                    </DialogTitle>
                    <DialogDescription>
                        {t('admin-pages.featureFlags.delete.description')}
                        {definition &&
                            ` ${t(definition.defaultValue ? 'admin-pages.featureFlags.delete.defaultOn' : 'admin-pages.featureFlags.delete.defaultOff')}`}
                    </DialogDescription>
                </DialogHeader>
                {remove.isError && (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {translateRefusalReason({
                            error: remove.error,
                            t,
                            fallback: t('admin-pages.featureFlags.delete.error')
                        })}
                    </p>
                )}
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={remove.isPending}
                    >
                        {t('admin-pages.featureFlags.form.cancel')}
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={() => remove.mutate()}
                        disabled={remove.isPending}
                    >
                        {t('admin-pages.featureFlags.delete.action')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
