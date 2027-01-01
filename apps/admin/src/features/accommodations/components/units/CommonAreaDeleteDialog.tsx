import { useRef, useState } from 'react';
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
import {
    type ListedCommonArea,
    useChangeCommonArea
} from '../../hooks/useAccommodationCommonAreas';
import { describeCommonAreaError } from '../../utils/common-area-errors';

const ROOT = 'admin-pages.accommodations.commonAreas.delete';

/** Props of {@link CommonAreaDeleteDialog}. */
export interface CommonAreaDeleteDialogProps {
    readonly accommodationId: string;
    readonly reason: string;
    readonly area: ListedCommonArea;
    readonly onOpenChange: (open: boolean) => void;
    readonly onDeleted: () => void;
}

/**
 * Deletes a common area (HOS-55). Its photos are not deleted: the API leaves them in the gallery of
 * the listing, in the same order and without the area, and the dialog says so before.
 */
export function CommonAreaDeleteDialog({
    accommodationId,
    reason,
    area,
    onOpenChange,
    onDeleted
}: CommonAreaDeleteDialogProps) {
    const { t, tPlural } = useTranslations();
    const changeArea = useChangeCommonArea({ accommodationId, reason, shownAreaIds: [] });
    const [failure, setFailure] = useState<{
        readonly message: string;
        readonly isGone: boolean;
    } | null>(null);
    const isDeleting = changeArea.isPending;
    const photos = area.mediaIds.length;

    /** A second click may come before the button is disabled. */
    const isSent = useRef(false);

    async function confirm(): Promise<void> {
        if (isSent.current) return;
        isSent.current = true;
        setFailure(null);
        try {
            await changeArea.mutateAsync({ kind: 'delete', areaId: area.id });
            onDeleted();
            onOpenChange(false);
        } catch (error) {
            setFailure(describeCommonAreaError({ error, t }));
        } finally {
            isSent.current = false;
        }
    }

    /** A deletion on its way cannot be cancelled: closing would say that it was. */
    const requestClose = (open: boolean): void => {
        if (!isDeleting) onOpenChange(open);
    };

    return (
        <Dialog
            open
            onOpenChange={requestClose}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{t(`${ROOT}.title`, { name: area.name })}</DialogTitle>
                    <DialogDescription>
                        {photos > 0 ? tPlural(`${ROOT}.photos`, photos) : t(`${ROOT}.noPhotos`)}
                    </DialogDescription>
                </DialogHeader>
                {failure ? (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {failure.message}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={isDeleting}
                        onClick={() => requestClose(false)}
                    >
                        {t('admin-pages.accommodations.units.form.cancel')}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={isDeleting || failure?.isGone}
                        onClick={() => void confirm()}
                    >
                        {t(
                            `admin-pages.accommodations.units.delete.${isDeleting ? 'deleting' : 'confirm'}`
                        )}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
