import {
    type AccommodationFamily,
    MAX_COMMON_AREAS_PER_LISTING,
    PermissionEnum,
    type PublicationStatusEnum
} from '@repo/schemas';
import { useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { canEditListing } from '@/features/listing/config/listing-moderation-actions';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions } from '@/hooks/use-user-permissions';
import { type ListedCommonArea, useCommonAreas } from '../../hooks/useAccommodationCommonAreas';
import { ChangeReasonField } from './ChangeReasonField';
import { CommonAreaDeleteDialog } from './CommonAreaDeleteDialog';
import { CommonAreaFormDialog } from './CommonAreaFormDialog';

const ROOT = 'admin-pages.accommodations.commonAreas';

/** Props of {@link CommonAreasPanel}. */
export interface CommonAreasPanelProps {
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly publicationStatus: PublicationStatusEnum | null | undefined;
}

/** The dialog that is open. */
type OpenDialog =
    | { readonly kind: 'form'; readonly area: ListedCommonArea | null; readonly opening: number }
    | { readonly kind: 'delete'; readonly area: ListedCommonArea };

/**
 * The common areas of a complex or hotel, for the team (HOS-55): a pool, a shared kitchen. As in
 * the units, every change is made on somebody else's listing, so it needs the permission for that
 * and is registered with the reason that was written.
 */
export function CommonAreasPanel({
    accommodationId,
    family,
    publicationStatus
}: CommonAreasPanelProps) {
    const { t, tPlural } = useTranslations();
    const { addToast } = useToast();
    const [reason, setReason] = useState('');
    const [dialog, setDialog] = useState<OpenDialog | null>(null);
    const hasPermission = useHasAllPermissions([
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ]);
    const query = useCommonAreas({ accommodationId, enabled: family !== 'SINGLE' });

    if (family === 'SINGLE') {
        return <p className="text-muted-foreground">{t(`${ROOT}.notMultiple`)}</p>;
    }
    if (query.isLoading) return <div className="h-32 animate-pulse rounded-md bg-muted" />;
    if (!query.data) {
        return (
            <QueryErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
                title={t(`${ROOT}.loadError`)}
            />
        );
    }

    const areas = query.data;
    const canEdit = hasPermission && canEditListing({ publicationStatus });
    // Over a list that is not the last one, a new attempt could repeat what was already made.
    const isBusy = query.isRefetchError || query.isFetching;
    const isFull = areas.length >= MAX_COMMON_AREAS_PER_LISTING;

    const closeDialog = (open: boolean): void => {
        if (!open) setDialog(null);
    };
    const tellDone = (key: 'saved' | 'created' | 'deleted'): void =>
        addToast({ message: t(`${ROOT}.done.${key}`), variant: 'success' });

    /** Opens the form again over what the API has now. */
    async function reload(areaId: string): Promise<void> {
        const { data, error } = await query.refetch();
        if (error || !data) {
            addToast({ message: t(`${ROOT}.loadError`), variant: 'error' });
            return;
        }
        const area = data.find(({ id }) => id === areaId);
        setDialog(area ? { kind: 'form', area, opening: Date.now() } : null);
        if (!area) addToast({ message: t(`${ROOT}.errors.gone`), variant: 'error' });
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="font-semibold text-lg">{t(`${ROOT}.title`)}</h2>
                    <p className="text-muted-foreground text-sm">{t(`${ROOT}.subtitle`)}</p>
                </div>
                {canEdit ? (
                    <Button
                        type="button"
                        disabled={isBusy || isFull}
                        onClick={() => setDialog({ kind: 'form', area: null, opening: 0 })}
                    >
                        {t(`${ROOT}.actions.add`)}
                    </Button>
                ) : null}
            </div>

            {query.isRefetchError ? (
                <QueryErrorState
                    error={query.error}
                    onRetry={() => void query.refetch()}
                    title={t(`${ROOT}.refreshError`)}
                />
            ) : null}
            {canEdit ? (
                <ChangeReasonField
                    value={reason}
                    onChange={setReason}
                />
            ) : (
                <p className="text-muted-foreground text-sm">
                    {t(`${ROOT}.${hasPermission ? 'stateBlocksEdit' : 'readOnly'}`)}
                </p>
            )}
            {canEdit && isFull ? (
                <p className="text-sm">
                    {t(`${ROOT}.full`, { max: MAX_COMMON_AREAS_PER_LISTING })}
                </p>
            ) : null}

            {areas.length === 0 ? (
                <p className="text-muted-foreground">{t(`${ROOT}.empty`)}</p>
            ) : (
                <ul className="space-y-3">
                    {areas.map((area) => (
                        <li key={area.id}>
                            <Card className="flex flex-wrap items-start justify-between gap-3 p-4">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="font-semibold">{area.name}</h3>
                                        <Badge variant="outline">
                                            {t(`${ROOT}.kinds.${area.kind}`)}
                                        </Badge>
                                        <Badge variant="secondary">
                                            {t(
                                                `${ROOT}.${area.isPaidExtra ? 'paidExtra' : 'included'}`
                                            )}
                                        </Badge>
                                    </div>
                                    {area.description ? (
                                        <p className="whitespace-pre-line text-sm">
                                            {area.description}
                                        </p>
                                    ) : null}
                                    <p className="text-muted-foreground text-sm">
                                        {area.schedule
                                            ? `${t(`${ROOT}.scheduleOf`, { schedule: area.schedule })} · `
                                            : ''}
                                        {tPlural(`${ROOT}.photoCount`, area.mediaIds.length)}
                                    </p>
                                </div>
                                {canEdit ? (
                                    <div className="flex gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={isBusy}
                                            aria-label={t(`${ROOT}.actions.editNamed`, {
                                                name: area.name
                                            })}
                                            onClick={() =>
                                                setDialog({ kind: 'form', area, opening: 0 })
                                            }
                                        >
                                            {t(`${ROOT}.actions.edit`)}
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={isBusy}
                                            aria-label={t(`${ROOT}.actions.deleteNamed`, {
                                                name: area.name
                                            })}
                                            onClick={() => setDialog({ kind: 'delete', area })}
                                        >
                                            {t(`${ROOT}.actions.delete`)}
                                        </Button>
                                    </div>
                                ) : null}
                            </Card>
                        </li>
                    ))}
                </ul>
            )}

            {dialog?.kind === 'form' ? (
                <CommonAreaFormDialog
                    key={`${dialog.area?.id ?? 'new'}-${dialog.opening}`}
                    accommodationId={accommodationId}
                    reason={reason}
                    area={dialog.area}
                    areaIds={areas.map(({ id }) => id)}
                    onOpenChange={closeDialog}
                    onSaved={() => tellDone(dialog.area ? 'saved' : 'created')}
                    onReload={() => dialog.area && void reload(dialog.area.id)}
                />
            ) : null}
            {dialog?.kind === 'delete' ? (
                <CommonAreaDeleteDialog
                    accommodationId={accommodationId}
                    reason={reason}
                    area={dialog.area}
                    onOpenChange={closeDialog}
                    onDeleted={() => tellDone('deleted')}
                />
            ) : null}
        </div>
    );
}
