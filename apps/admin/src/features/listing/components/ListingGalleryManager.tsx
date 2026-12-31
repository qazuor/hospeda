/**
 * ListingGalleryManager
 *
 * Dedicated gallery management UI for venue/experience listing photos
 * (HOS-382). Vertical-agnostic mirror of accommodations' `GalleryManager` —
 * operates on the relational `venue_media` / `experience_media` tables
 * via the HOS-372 granular admin endpoints — each operation persists
 * immediately (settle-and-refetch). No accumulate-and-save, no drag-and-drop
 * reorder.
 *
 * Layout:
 *   ┌─────────────────────────────────────────────────┐
 *   │  PORTADA (featured slot)                        │
 *   │  · Empty → upload button                        │
 *   │  · Set   → thumbnail + remove (✕) button        │
 *   ├─────────────────────────────────────────────────┤
 *   │  GALERÍA grid (non-featured visible rows)       │
 *   │  · Each item: thumbnail + remove button          │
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
 * Decisions carried over from the accommodation gallery precedent (SPEC-204):
 * - role:'gallery' for ALL uploads (role:'featured' would collide publicId for multiple rows)
 * - No reorder / no dnd-kit
 * - No archive/restore (the admin API exposes no such routes for either
 *   listing vertical — see `useListingMedia` module docs)
 * - Replacing portada is non-destructive (upload → add → setFeatured; backend clears old)
 */

import { AddIcon, LoaderIcon } from '@repo/icons';
import { ModerationStatusEnum } from '@repo/schemas';
import * as React from 'react';
import { GalleryCoverSection } from '@/components/gallery/GalleryCoverSection';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { ListingGalleryAlerts } from '@/features/listing/components/ListingGalleryAlerts';
import { ListingGalleryGridItem } from '@/features/listing/components/ListingGalleryGridItem';
import {
    type ListingMedia,
    type ListingMediaVertical,
    useListingMediaAdd,
    useListingMediaAddFeatured,
    useListingMediaList,
    useListingMediaRemove,
    useListingMediaSetFeatured
} from '@/features/listing/hooks/useListingMedia';
import { useRefusedAddHandling } from '@/features/listing/hooks/useRefusedAddHandling';
import { PhotoQueueLink } from '@/features/moderation-queue/components/PhotoQueueLink';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useMediaUpload } from '@/hooks/use-media-upload';
import { useTranslations } from '@/hooks/use-translations';
import { deriveAltFromEntityName } from '@/lib/utils/media-alt.utils';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/**
 * Props for ListingGalleryManager.
 */
export interface ListingGalleryManagerProps {
    /** Which listing vertical this gallery belongs to. */
    readonly vertical: ListingMediaVertical;
    /** UUID of the venue/experience listing whose gallery is being managed. */
    readonly entityId: string;
    /**
     * Display name of the listing, if already available to the caller (e.g.
     * from the page's own entity query). Used to derive a non-empty `alt`
     * fallback for newly-uploaded photos — see `deriveAltFromEntityName`.
     * Optional; when absent, uploads are added without `alt` (current
     * behaviour), never with an invalid one.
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
     * `ownerId` of the listing, when known (HOS-2785). When it differs from the
     * signed-in user, photos are registered WITHOUT a moderation verdict (a
     * foreign write is action 15, which never carries one) and stay `PENDING`.
     * Absent or `null` means "not foreign".
     */
    readonly entityOwnerId?: string | null;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Hidden file-input trigger. Opens the OS file picker and calls `onFile` with
 * the selected File.
 */
function useFileInput(onFile: (file: File) => void) {
    const inputRef = React.useRef<HTMLInputElement>(null);

    const open = React.useCallback(() => {
        inputRef.current?.click();
    }, []);

    const handleChange = React.useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (file) {
                onFile(file);
                // Reset so the same file can be re-selected after a failed upload
                e.target.value = '';
            }
        },
        [onFile]
    );

    return { inputRef, open, handleChange };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Full gallery management panel for a single venue/experience listing.
 *
 * Splits the visible media list into:
 *   - One optional `featured` row (the "Portada" slot).
 *   - The remaining non-featured `visible` rows (the gallery grid).
 */
export function ListingGalleryManager({
    vertical,
    entityId,
    entityName,
    isEntityLoading = false,
    entityOwnerId = null
}: ListingGalleryManagerProps) {
    const { t } = useTranslations();
    const { user } = useAuthContext();
    // Same test as `useVenuePage`. An own listing keeps the immediate APPROVED photo.
    const isForeignListing = Boolean(user?.id && entityOwnerId && entityOwnerId !== user.id);
    const moderationFields = React.useMemo(
        () => (isForeignListing ? {} : { moderationState: ModerationStatusEnum.APPROVED }),
        [isForeignListing]
    );

    const {
        data: allMedia = [],
        isLoading: isMediaLoading,
        isError,
        error,
        refetch
    } = useListingMediaList(vertical, entityId);
    // Gate on BOTH queries — see `isEntityLoading` JSDoc above for why.
    const isLoading = isMediaLoading || isEntityLoading;
    const addMutation = useListingMediaAdd(vertical, entityId);
    // HOS-803: the portada uploader has its own one-shot mutation — see below.
    const addFeaturedMutation = useListingMediaAddFeatured(vertical, entityId);
    const removeMutation = useListingMediaRemove(vertical, entityId);
    const setFeaturedMutation = useListingMediaSetFeatured(vertical, entityId);

    const { uploadEntityImage } = useMediaUpload();
    const { describeAddError, discardUploadedAsset } = useRefusedAddHandling();

    // Undefined when no valid alt can be built from the entity name.
    const derivedAlt = deriveAltFromEntityName(entityName);

    // ── Derived state ─────────────────────────────────────────────────────────
    const featuredRow: ListingMedia | undefined = allMedia.find((m) => m.isFeatured);
    const proposedCover =
        allMedia.find((m) => m.isCoverProposal && m.moderationState === 'PENDING') ??
        allMedia.find((m) => m.isCoverProposal && m.moderationState === 'REJECTED');
    const galleryRows: ListingMedia[] = allMedia.filter((m) => !m.isFeatured && !m.isCoverProposal);

    const anyMutationPending =
        addMutation.isPending ||
        removeMutation.isPending ||
        setFeaturedMutation.isPending ||
        uploadEntityImage.isPending;

    // HOS-2495: no client-side cap; the server answers LIMIT_REACHED past it.

    // ── Error state (per-operation) ───────────────────────────────────────────
    const [addError, setAddError] = React.useState<string | null>(null);
    const [removeError, setRemoveError] = React.useState<string | null>(null);
    const [setFeaturedError, setSetFeaturedError] = React.useState<string | null>(null);
    const [uploadError, setUploadError] = React.useState<string | null>(null);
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
                    entityType: vertical,
                    entityId,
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
            // promote it. The first runs the per-entity gallery cap, which
            // counts the gallery alone because a cover is not a gallery item —
            // so with the gallery full the registration was refused and the
            // promotion never ran. The row is now created already featured, and
            // the photo it replaces is DELETED in the same transaction — it does
            // NOT fall back into the gallery — so the swap moves no count and
            // there is no cappable intermediate state.
            try {
                await addFeaturedMutation.mutateAsync({
                    url,
                    publicId,
                    ...moderationFields,
                    ...(derivedAlt ? { alt: derivedAlt } : {})
                });
                setPendingNotice(isForeignListing);
            } catch (error) {
                setAddError(describeAddError(error));
                await discardUploadedAsset({ publicId, error });
            }
        },
        [
            vertical,
            entityId,
            uploadEntityImage,
            addFeaturedMutation,
            derivedAlt,
            moderationFields,
            isForeignListing,
            describeAddError,
            discardUploadedAsset,
            clearErrors,
            t
        ]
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
                    entityType: vertical,
                    entityId,
                    role: 'gallery'
                });
                url = uploaded.url;
                publicId = uploaded.publicId;
            } catch {
                setUploadError(t('admin-pages.gallery.errors.uploadFailed'));
                return;
            }

            try {
                await addMutation.mutateAsync({
                    url,
                    publicId,
                    ...moderationFields,
                    ...(derivedAlt ? { alt: derivedAlt } : {})
                });
                setPendingNotice(isForeignListing);
            } catch (error) {
                setAddError(describeAddError(error));
                await discardUploadedAsset({ publicId, error });
            }
        },
        [
            vertical,
            entityId,
            uploadEntityImage,
            addMutation,
            derivedAlt,
            moderationFields,
            isForeignListing,
            describeAddError,
            discardUploadedAsset,
            clearErrors,
            t
        ]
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
            } catch {
                setSetFeaturedError(t('admin-pages.gallery.errors.setFeaturedFailed'));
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
                                    <ListingGalleryGridItem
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
                                        onMakeCover={() => handleMakeCover(item.id)}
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
                </>
            )}
        </div>
    );
}
