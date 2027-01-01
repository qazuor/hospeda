import { AddIcon, ChevronLeftIcon, ChevronRightIcon } from '@repo/icons';
import { type AccommodationMedia, ModerationStatusEnum } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { ListingGalleryAlerts } from '@/features/listing/components/ListingGalleryAlerts';
import { useFileInput } from '@/hooks/use-file-input';
import { useMediaUpload } from '@/hooks/use-media-upload';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { deriveAltFromEntityName } from '@/lib/utils/media-alt.utils';
import {
    useAccommodationMediaAdd,
    useAccommodationMediaList,
    useAccommodationMediaRemove
} from '../../hooks/useAccommodationMedia';
import {
    PhotoOrderError,
    type PhotoOwner,
    useRefreshPhotos,
    useSavePhotoOrder,
    useUnitGroupPhotos
} from '../../hooks/useOwnedPhotos';
import { describeUnitError } from '../../utils/unit-errors';
import { GalleryGridItem } from '../GalleryGridItem';
import { GalleryPhotoTextDialog } from '../GalleryPhotoTextDialog';

const ROOT = 'admin-pages.gallery';

/** Props of {@link OwnedPhotosPanel}. */
export interface OwnedPhotosPanelProps {
    readonly accommodationId: string;
    /** Name of the listing, for the text of an uploaded photo. */
    readonly entityName?: string;
    /** Whose photos. It never changes: another owner is another panel. */
    readonly owner: PhotoOwner;
    /** The photos of the area. Empty for a group, whose photos are read here. */
    readonly areaMediaIds: readonly string[];
    readonly canEdit: boolean;
    /** Tells when another owner cannot be chosen, and why. */
    readonly onLockChange: (lock: 'saving' | 'unsavedOrder' | null) => void;
}

/**
 * The photos of one unit group or one common area (HOS-55): their order, their texts and, for an
 * area, new ones. None of them can be the cover of the listing, so nothing here offers it.
 */
export function OwnedPhotosPanel({
    accommodationId,
    entityName,
    owner,
    areaMediaIds,
    canEdit,
    onLockChange
}: OwnedPhotosPanelProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const gallery = useAccommodationMediaList(accommodationId);
    const groupPhotos = useUnitGroupPhotos({ accommodationId, owner });
    const addPhoto = useAccommodationMediaAdd(accommodationId);
    const removePhoto = useAccommodationMediaRemove(accommodationId);
    const saveOrder = useSavePhotoOrder(accommodationId);
    const refreshPhotos = useRefreshPhotos(accommodationId);
    const { uploadEntityImage } = useMediaUpload();
    const [edited, setEdited] = useState<AccommodationMedia | null>(null);
    /** From the file to the end: between both requests nothing else is pending. */
    const [isUploading, setIsUploading] = useState(false);
    const [draft, setDraft] = useState<readonly string[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pendingNotice, setPendingNotice] = useState(false);

    const query = owner.kind === 'group' ? groupPhotos : gallery;
    const saved: readonly AccommodationMedia[] =
        owner.kind === 'group'
            ? (groupPhotos.data ?? [])
            : (gallery.data ?? []).filter(({ id }) => areaMediaIds.includes(id));

    // The order names every photo: over other photos it means nothing.
    if (draft && (draft.length !== saved.length || !saved.every(({ id }) => draft.includes(id)))) {
        setDraft(null);
        setError(t(`${ROOT}.order.changed`));
    }

    const isSaving = isUploading || removePhoto.isPending || saveOrder.isPending;
    const lock = isSaving ? 'saving' : draft ? 'unsavedOrder' : null;
    useEffect(() => {
        onLockChange(lock);
        return () => onLockChange(null);
    }, [lock, onLockChange]);

    const startAction = (): void => {
        setError(null);
        setPendingNotice(false);
    };

    /** Uploads a photo of the area. A group takes none from here. */
    async function addFile(file: File): Promise<void> {
        startAction();
        let uploaded: { readonly url: string; readonly publicId: string };
        try {
            uploaded = await uploadEntityImage.mutateAsync({
                file,
                entityType: 'accommodation',
                entityId: accommodationId,
                role: 'gallery'
            });
        } catch {
            setError(t(`${ROOT}.errors.uploadFailed`));
            return;
        }
        const alt = deriveAltFromEntityName(entityName);
        try {
            const media = await addPhoto.mutateAsync({
                url: uploaded.url,
                publicId: uploaded.publicId,
                commonAreaId: owner.id,
                ...(alt ? { alt } : {})
            });
            setPendingNotice(media.moderationState === ModerationStatusEnum.PENDING);
        } catch {
            setError(t(`${ROOT}.errors.addFailed`));
        }
        await refreshPhotos();
    }
    const fileInput = useFileInput((file) => {
        setIsUploading(true);
        void addFile(file).finally(() => setIsUploading(false));
    });

    async function remove(mediaId: string): Promise<void> {
        startAction();
        try {
            await removePhoto.mutateAsync({ mediaId });
        } catch (reason) {
            // A published group cannot lose its last photo: the API says what it needs.
            setError(describeUnitError({ error: reason, t }).message);
        }
        await refreshPhotos();
    }

    async function save(mediaIds: readonly string[]): Promise<void> {
        startAction();
        try {
            await saveOrder.mutateAsync({ owner, mediaIds });
            setDraft(null);
            addToast({ message: t(`${ROOT}.order.saved`), variant: 'success' });
        } catch (reason) {
            if (reason instanceof PhotoOrderError) {
                if (reason.kind === 'changed') setDraft(null);
                setError(t(`${ROOT}.order.${reason.kind}`));
                return;
            }
            setError(describeUnitError({ error: reason, t }).message);
        }
    }

    if (query.isLoading) return <div className="h-48 animate-pulse rounded-lg border bg-muted" />;
    if (!query.data) {
        return (
            <QueryErrorState
                error={query.error}
                title={t(`${ROOT}.errors.loadFailed`)}
                onRetry={() => void query.refetch()}
            />
        );
    }

    const ids = draft ?? saved.map(({ id }) => id);
    const photos = ids.flatMap((id) => saved.find((photo) => photo.id === id) ?? []);
    const move = (from: number, to: number): void => {
        const next = [...ids];
        next.splice(to, 0, ...next.splice(from, 1));
        setDraft(next.join() === saved.map(({ id }) => id).join() ? null : next);
    };

    return (
        <section
            className="space-y-4"
            aria-label={t(`${ROOT}.owner.${owner.kind}Title`, { name: owner.name })}
        >
            <UnsavedChangesGuard
                isDirty={() => draft !== null}
                isSaving={() => isSaving}
            />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <h2 className="font-semibold text-base">
                        {t(`${ROOT}.owner.${owner.kind}Title`, { name: owner.name })}{' '}
                        <span className="font-normal text-muted-foreground">({photos.length})</span>
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {t(`${ROOT}.owner.${owner.kind}Hint`)}
                    </p>
                    {owner.kind === 'group' ? (
                        <p className="text-muted-foreground text-sm">
                            {t(`${ROOT}.owner.groupUpload`)}
                        </p>
                    ) : null}
                    {canEdit ? null : (
                        <p className="text-muted-foreground text-sm">
                            {t(`${ROOT}.owner.readOnly`)}
                        </p>
                    )}
                </div>
                {canEdit && owner.kind === 'area' ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        disabled={lock !== null}
                        onClick={fileInput.open}
                    >
                        <AddIcon
                            className="h-4 w-4"
                            aria-hidden="true"
                        />
                        {t(`${ROOT}.grid.actions.add`)}
                    </Button>
                ) : null}
            </div>

            <ListingGalleryAlerts
                t={t}
                errorMessage={error}
                showPendingNotice={pendingNotice}
            />
            {draft ? (
                <div
                    role="status"
                    className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted p-3 text-sm"
                >
                    <span className="mr-auto">{t(`${ROOT}.order.pending`)}</span>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSaving}
                        onClick={() => setDraft(null)}
                    >
                        {t(`${ROOT}.order.discard`)}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        disabled={isSaving}
                        onClick={() => void save(draft)}
                    >
                        {t(`${ROOT}.order.${saveOrder.isPending ? 'saving' : 'save'}`)}
                    </Button>
                </div>
            ) : null}

            {photos.length === 0 ? (
                <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground text-sm">
                    {t(`${ROOT}.owner.empty`)}
                </p>
            ) : (
                <ol className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                    {photos.map((photo, index) => (
                        <li key={photo.id}>
                            <GalleryGridItem
                                t={t}
                                item={photo}
                                anyMutationPending={lock !== null}
                                isPromoting={false}
                                isRemoving={
                                    removePhoto.isPending &&
                                    removePhoto.variables?.mediaId === photo.id
                                }
                                onEditText={canEdit ? () => setEdited(photo) : undefined}
                                onRemove={canEdit ? () => void remove(photo.id) : undefined}
                            />
                            {canEdit ? (
                                <div className="mt-1 flex justify-center gap-1">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={isSaving || index === 0}
                                        aria-label={t(`${ROOT}.order.moveBack`, {
                                            position: index + 1
                                        })}
                                        onClick={() => move(index, index - 1)}
                                    >
                                        <ChevronLeftIcon
                                            className="h-4 w-4"
                                            aria-hidden="true"
                                        />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={isSaving || index === photos.length - 1}
                                        aria-label={t(`${ROOT}.order.moveForward`, {
                                            position: index + 1
                                        })}
                                        onClick={() => move(index, index + 1)}
                                    >
                                        <ChevronRightIcon
                                            className="h-4 w-4"
                                            aria-hidden="true"
                                        />
                                    </Button>
                                </div>
                            ) : null}
                        </li>
                    ))}
                </ol>
            )}

            {owner.kind === 'area' ? (
                <input
                    ref={fileInput.inputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    aria-label={t(`${ROOT}.grid.actions.add`)}
                    onChange={fileInput.handleChange}
                    tabIndex={-1}
                />
            ) : null}
            <GalleryPhotoTextDialog
                accommodationId={accommodationId}
                photo={edited}
                onClose={() => setEdited(null)}
            />
        </section>
    );
}
