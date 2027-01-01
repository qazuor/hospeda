/**
 * GalleryManager
 *
 * Dedicated gallery management UI for accommodation photos.
 * Operates on the relational `accommodation_media` table via the SPEC-204
 * granular endpoints — each operation persists immediately (settle-and-refetch).
 * No accumulate-and-save, no drag-and-drop reorder.
 *
 * Layout:
 *   ┌─────────────────────────────────────────────────┐
 *   │  PORTADA (featured slot)                        │
 *   │  · Empty → upload button                        │
 *   │  · Set   → thumbnail + remove (✕) button        │
 *   ├─────────────────────────────────────────────────┤
 *   │  GALERÍA grid (non-featured visible rows)       │
 *   │  · Each item: thumbnail + remove button         │
 *   │  · Add button (cap enforced by the server)       │
 *   └─────────────────────────────────────────────────┘
 *
 * Upload flow (portada):
 *   uploadEntityImage({ role:'gallery' }) → addMedia({ url, publicId }) → setFeatured({ mediaId })
 *
 * Upload flow (gallery item):
 *   uploadEntityImage({ role:'gallery' }) → addMedia({ url, publicId })
 *
 * Remove portada = removeMedia (the endpoint soft-deletes; no separate unfeature endpoint).
 *
 * SPEC-204 locked decisions honoured:
 * - role:'gallery' for ALL uploads (role:'featured' would collide publicId for multiple rows)
 * - No reorder / no dnd-kit
 * - Replacing portada is non-destructive (upload → add → setFeatured; backend clears old)
 */

import { AddIcon, LoaderIcon } from '@repo/icons';
import type { AccommodationMedia } from '@repo/schemas';
import { ModerationStatusEnum } from '@repo/schemas';
import * as React from 'react';
import { GalleryCoverSection } from '@/components/gallery/GalleryCoverSection';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { GalleryGridItem } from '@/features/accommodations/components/GalleryGridItem';
import { GalleryPhotoTextDialog } from '@/features/accommodations/components/GalleryPhotoTextDialog';
import type { ListedCommonArea } from '@/features/accommodations/hooks/useAccommodationCommonAreas';
import {
    useAccommodationMediaAdd,
    useAccommodationMediaAddFeatured,
    useAccommodationMediaList,
    useAccommodationMediaRemove,
    useAccommodationMediaSetFeatured
} from '@/features/accommodations/hooks/useAccommodationMedia';
import { ListingGalleryAlerts } from '@/features/listing/components/ListingGalleryAlerts';
import { PhotoQueueLink } from '@/features/moderation-queue/components/PhotoQueueLink';
import { useFileInput } from '@/hooks/use-file-input';
import { useMediaUpload } from '@/hooks/use-media-upload';
import { useTranslations } from '@/hooks/use-translations';
import { readApiRefusal, translateAdminApiError } from '@/lib/errors';
import { deriveAltFromEntityName } from '@/lib/utils/media-alt.utils';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/**
 * Props for GalleryManager.
 */
export interface GalleryManagerProps {
    /** UUID of the accommodation whose gallery is being managed. */
    readonly accommodationId: string;
    /**
     * Display name of the accommodation, if already available to the caller
     * (the edit/view route already fetches it for the breadcrumb). Used to
     * derive a non-empty `alt` fallback for newly-uploaded photos — see
     * `deriveAltFromEntityName`. Optional; when absent, uploads are added
     * without `alt` (current behaviour), never with an invalid one.
     */
    readonly entityName?: string;
    /**
     * Whether the entity-detail query that provides `entityName` is still
     * loading. The media list query and the entity-detail query run in
     * parallel and settle independently — a fast media response can render
     * the upload controls while `entityName` is still `undefined`, so an
     * upload started in that window is added with NO `alt` at all. Since
     * there is no update-media endpoint, that gap is permanent for the
     * photo. Passing this keeps the existing loading skeleton up until BOTH
     * queries have settled, closing the race at its source. Optional;
     * defaults to `false` so callers that don't fetch the entity separately
     * are unaffected.
     */
    readonly isEntityLoading?: boolean;
    /**
     * The common areas of a complex or hotel (HOS-55). Their photos are also here, named, and none
     * of them can be the cover of the listing.
     */
    readonly areas?: readonly ListedCommonArea[];
    /** Tells when something is being uploaded or saved. */
    readonly onBusyChange?: (isBusy: boolean) => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Full gallery management panel for a single accommodation.
 *
 * Splits the visible media list into:
 *   - One optional `featured` row (the "Portada" slot).
 *   - The remaining non-featured `visible` rows (the gallery grid).
 */
export function GalleryManager({
    accommodationId,
    entityName,
    isEntityLoading = false,
    areas = [],
    onBusyChange
}: GalleryManagerProps) {
    const { t } = useTranslations();

    // ── Data ──────────────────────────────────────────────────────────────────
    const {
        data: allMedia = [],
        isLoading: isMediaLoading,
        isError,
        error,
        refetch
    } = useAccommodationMediaList(accommodationId);
    // Gate on BOTH queries — see `isEntityLoading` JSDoc above for why.
    const isLoading = isMediaLoading || isEntityLoading;

    const addMutation = useAccommodationMediaAdd(accommodationId);
    // HOS-803: the portada uploader has its own one-shot mutation — see below.
    const addFeaturedMutation = useAccommodationMediaAddFeatured(accommodationId);
    const removeMutation = useAccommodationMediaRemove(accommodationId);
    const setFeaturedMutation = useAccommodationMediaSetFeatured(accommodationId);

    const { uploadEntityImage } = useMediaUpload();

    // Derived once per render — undefined when no valid alt can be built
    // (missing name, or a name that can't satisfy the schema's bounds).
    const derivedAlt = deriveAltFromEntityName(entityName);

    // ── Derived state ─────────────────────────────────────────────────────────
    const featuredRow: AccommodationMedia | undefined = allMedia.find((m) => m.isFeatured);
    const proposedCover =
        allMedia.find((m) => m.isCoverProposal && m.moderationState === 'PENDING') ??
        allMedia.find((m) => m.isCoverProposal && m.moderationState === 'REJECTED');
    const galleryRows: AccommodationMedia[] = allMedia.filter(
        (m) => !m.isFeatured && !m.isCoverProposal
    );

    /** The name of the area of each photo that has one. */
    const areaNames = new Map(
        areas.flatMap(({ name, mediaIds }) => mediaIds.map((id) => [id, name] as const))
    );

    const anyMutationPending =
        addMutation.isPending ||
        removeMutation.isPending ||
        setFeaturedMutation.isPending ||
        uploadEntityImage.isPending;

    const isBusy = anyMutationPending || addFeaturedMutation.isPending;
    React.useEffect(() => {
        onBusyChange?.(isBusy);
        return () => onBusyChange?.(false);
    }, [isBusy, onBusyChange]);

    // HOS-2495: no client-side cap. The server enforces the owner's effective
    // photo cap (plan + add-ons + grants) and answers LIMIT_REACHED past it.

    // ── Error state (per-operation) ───────────────────────────────────────────
    // HOS-388: which photo's text dialog is open, if any.
    const [photoBeingEdited, setPhotoBeingEdited] = React.useState<AccommodationMedia | null>(null);

    const [addError, setAddError] = React.useState<string | null>(null);
    const [removeError, setRemoveError] = React.useState<string | null>(null);
    const [setFeaturedError, setSetFeaturedError] = React.useState<string | null>(null);
    const [uploadError, setUploadError] = React.useState<string | null>(null);
    // HOS-4528: the server decides the state of an added photo (approved for the owner, pending
    // for the team on somebody else's listing), so it is read from its answer and never sent.
    const [pendingNotice, setPendingNotice] = React.useState(false);

    const clearErrors = React.useCallback(() => {
        setAddError(null);
        setRemoveError(null);
        setSetFeaturedError(null);
        setUploadError(null);
        setPendingNotice(false);
    }, []);

    // ── Portada upload handler ────────────────────────────────────────────────

    const handlePortadaFile = React.useCallback(
        async (file: File) => {
            clearErrors();

            // 1. Upload to Cloudinary (role:'gallery' — NOT 'featured' to avoid publicId collision)
            let url: string;
            let publicId: string;
            try {
                const uploaded = await uploadEntityImage.mutateAsync({
                    file,
                    entityType: 'accommodation',
                    entityId: accommodationId,
                    role: 'gallery'
                });
                url = uploaded.url;
                publicId = uploaded.publicId;
            } catch {
                setUploadError(t('admin-pages.gallery.errors.uploadFailed'));
                return;
            }

            // 2. Register it as the cover — ONE request (HOS-803).
            //
            // This used to be two: register an ordinary gallery row, then
            // promote it. The first of those runs the plan photo cap, which
            // counts the gallery alone because a cover is not a gallery item —
            // so with the gallery at the cap the upload was refused and the
            // promotion never ran. The row is now created already featured, and
            // the photo it replaces is DELETED in the same transaction — it does
            // NOT fall back into the gallery — so the swap moves no count and
            // there is no cappable intermediate state.
            try {
                const { media } = await addFeaturedMutation.mutateAsync({
                    url,
                    publicId,
                    ...(derivedAlt ? { alt: derivedAlt } : {})
                });
                setPendingNotice(media.moderationState === ModerationStatusEnum.PENDING);
            } catch {
                setAddError(t('admin-pages.gallery.errors.addFailed'));
            }
        },
        [accommodationId, uploadEntityImage, addFeaturedMutation, derivedAlt, t, clearErrors]
    );

    const portadaInput = useFileInput(handlePortadaFile);

    // ── Remove portada ────────────────────────────────────────────────────────

    const handleRemovePortada = React.useCallback(async () => {
        if (!featuredRow) return;
        clearErrors();
        try {
            await removeMutation.mutateAsync({ mediaId: featuredRow.id });
        } catch {
            setRemoveError(t('admin-pages.gallery.errors.removeFailed'));
        }
    }, [featuredRow, removeMutation, t, clearErrors]);

    // ── Gallery add handler ───────────────────────────────────────────────────

    const handleGalleryFile = React.useCallback(
        async (file: File) => {
            clearErrors();

            let url: string;
            let publicId: string;
            try {
                const uploaded = await uploadEntityImage.mutateAsync({
                    file,
                    entityType: 'accommodation',
                    entityId: accommodationId,
                    role: 'gallery'
                });
                url = uploaded.url;
                publicId = uploaded.publicId;
            } catch {
                setUploadError(t('admin-pages.gallery.errors.uploadFailed'));
                return;
            }

            try {
                const media = await addMutation.mutateAsync({
                    url,
                    publicId,
                    ...(derivedAlt ? { alt: derivedAlt } : {})
                });
                setPendingNotice(media.moderationState === ModerationStatusEnum.PENDING);
            } catch {
                setAddError(t('admin-pages.gallery.errors.addFailed'));
            }
        },
        [accommodationId, uploadEntityImage, addMutation, derivedAlt, t, clearErrors]
    );

    const galleryInput = useFileInput(handleGalleryFile);

    // ── Remove gallery item ───────────────────────────────────────────────────

    const handleRemoveGalleryItem = React.useCallback(
        async (mediaId: string) => {
            clearErrors();
            try {
                await removeMutation.mutateAsync({ mediaId });
            } catch {
                setRemoveError(t('admin-pages.gallery.errors.removeFailed'));
            }
        },
        [removeMutation, t, clearErrors]
    );

    // ── Promote a gallery item to portada (HOS-389 §1) ────────────────────────

    /**
     * Promotes an EXISTING gallery photo to the featured slot.
     *
     * Setting a cover is a three-step chain — upload → addMedia → setFeatured —
     * and when only the last step fails the row lands in the gallery
     * unfeatured. Without this button the only recovery was uploading the same
     * file again, which produces a second row and a second billed Cloudinary
     * asset. The mutation itself was already wired here for the upload flow;
     * what was missing was any way to reach it for a photo already in the grid.
     */
    const handleMakeCover = React.useCallback(
        async (mediaId: string) => {
            clearErrors();
            try {
                await setFeaturedMutation.mutateAsync({ mediaId });
            } catch (reason) {
                const refusal = readApiRefusal(reason);
                setSetFeaturedError(
                    // Somebody gave it to an area in the meantime: say why it cannot be.
                    refusal?.code === 'UNIT_PHOTO_CANNOT_BE_COVER'
                        ? translateAdminApiError({ error: { code: refusal.code }, t })
                        : t('admin-pages.gallery.errors.setFeaturedFailed')
                );
            }
        },
        [setFeaturedMutation, t, clearErrors]
    );

    // ── Render ────────────────────────────────────────────────────────────────

    return (
        <div className="space-y-8">
            <PhotoQueueLink />
            {/* Loading skeleton */}
            {isLoading && (
                <div className="space-y-4">
                    <div className="h-48 animate-pulse rounded-lg border bg-muted" />
                    <div className="grid grid-cols-3 gap-4">
                        {Array.from({ length: 3 }).map((_, i) => (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder
                                key={i}
                                className="aspect-square animate-pulse rounded-lg border bg-muted"
                            />
                        ))}
                    </div>
                </div>
            )}

            {/* Load error */}
            {isError && !isLoading && (
                <QueryErrorState
                    error={error}
                    title={t('admin-pages.gallery.errors.loadFailed')}
                    onRetry={() => void refetch()}
                />
            )}

            {/* Global operation errors */}
            <ListingGalleryAlerts
                t={t}
                errorMessage={uploadError ?? addError ?? removeError ?? setFeaturedError}
                showPendingNotice={pendingNotice}
            />

            {!isLoading && !isError && (
                <>
                    {/* ── Portada slot ─────────────────────────────────────── */}
                    <GalleryCoverSection
                        labels={t}
                        cover={featuredRow}
                        proposal={proposedCover}
                        onRemoveProposal={handleRemoveGalleryItem}
                        isPending={anyMutationPending}
                        isUploadPending={uploadEntityImage.isPending}
                        isRemovingPortada={
                            removeMutation.isPending &&
                            removeMutation.variables?.mediaId === featuredRow?.id
                        }
                        onReplace={portadaInput.open}
                        onFileInputChange={portadaInput.handleChange}
                        fileInputRef={portadaInput.inputRef}
                        onRemove={handleRemovePortada}
                        onEditText={
                            featuredRow ? () => setPhotoBeingEdited(featuredRow) : undefined
                        }
                    />

                    {/* ── Gallery grid ─────────────────────────────────────── */}
                    <section aria-label={t('admin-pages.gallery.grid.title')}>
                        <div className="mb-3 flex items-center justify-between">
                            <h2 className="font-semibold text-base">
                                {t('admin-pages.gallery.grid.title')}{' '}
                                <span
                                    data-testid="gallery-photo-count"
                                    className="font-normal text-muted-foreground"
                                >
                                    ({galleryRows.length})
                                </span>
                            </h2>

                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={galleryInput.open}
                                disabled={anyMutationPending}
                                className="gap-1.5"
                            >
                                {anyMutationPending && uploadEntityImage.isPending ? (
                                    <LoaderIcon className="h-4 w-4 animate-spin" />
                                ) : (
                                    <AddIcon className="h-4 w-4" />
                                )}
                                {t('admin-pages.gallery.grid.actions.add')}
                            </Button>
                        </div>

                        {galleryRows.length === 0 ? (
                            <div className="rounded-lg border border-dashed p-8 text-center">
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-pages.gallery.grid.empty')}
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                                {galleryRows.map((item) => (
                                    <GalleryGridItem
                                        areaName={areaNames.get(item.id)}
                                        key={item.id}
                                        t={t}
                                        item={item}
                                        anyMutationPending={anyMutationPending}
                                        isPromoting={
                                            setFeaturedMutation.isPending &&
                                            setFeaturedMutation.variables?.mediaId === item.id
                                        }
                                        isRemoving={
                                            removeMutation.isPending &&
                                            removeMutation.variables?.mediaId === item.id
                                        }
                                        onMakeCover={
                                            areaNames.has(item.id)
                                                ? undefined
                                                : () => handleMakeCover(item.id)
                                        }
                                        onEditText={() => setPhotoBeingEdited(item)}
                                        onRemove={() => handleRemoveGalleryItem(item.id)}
                                    />
                                ))}
                            </div>
                        )}

                        {/* Hidden file input for gallery */}
                        <input
                            ref={galleryInput.inputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            onChange={galleryInput.handleChange}
                            tabIndex={-1}
                        />
                    </section>

                    {/* HOS-388: text editor for whichever photo was picked. */}
                    <GalleryPhotoTextDialog
                        accommodationId={accommodationId}
                        photo={photoBeingEdited}
                        onClose={() => setPhotoBeingEdited(null)}
                    />
                </>
            )}
        </div>
    );
}
