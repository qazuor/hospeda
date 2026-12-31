/**
 * @file use-photo-section.ts
 * @description State + handlers for `PhotoSection.client.tsx` (HOS-122),
 * extracted into a hook so the component file stays render-focused and under
 * the repo's 500-line ceiling.
 *
 * Owns: hydration from `listMedia`, per-operation persistence (add / remove /
 * set-featured / reorder), multi-file sequential upload, and drag-and-drop
 * state for both the featured slot and the gallery grid. See
 * `PhotoSection.client.tsx`'s file header for the full behavioral contract —
 * this file is the "how", that one is the "what/why".
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    type EditorAutoSaveState,
    reportEditorAutoSave
} from '@/components/account/editor-shell/editor-auto-save-signal';
import type { ListingPhotoRow } from '@/lib/api/listing-photo-api';
import type { AccommodationMediaItem, ApiError } from '@/lib/api/types';
import { withLimitAddonOffer } from '@/lib/billing/limit-addon-offer';
import { createTranslations } from '@/lib/i18n';
import { webLogger } from '@/lib/logger';
import { compressImageForUpload, isCompressionUnavailable } from '@/lib/media/compress-image';
import { describeUploadEntityError } from '@/lib/media/upload-entity-error';
import { addToast } from '@/store/toast-store';
import {
    buildCompressionUnsupportedTooLargeMessage,
    mediaRowToItem,
    splitMediaRows,
    validatePhotoFileSize,
    validatePhotoFileType
} from './photo-section-helpers';
import {
    describeAddMediaError,
    legacyToDisplay,
    type UsePhotoSectionParams,
    type UsePhotoSectionResult
} from './photo-section-model';
import { useGalleryUpload } from './use-gallery-upload';
import { usePhotoAllowance } from './use-photo-allowance';
import { usePhotoGalleryMutations } from './use-photo-gallery-mutations';

export type { UploadBatchProgress } from './photo-section-model';
export type { UsePhotoSectionParams, UsePhotoSectionResult };

/**
 * Self-contained photo-section state machine (SPEC-204 persistence model +
 * HOS-122 multi-upload / reorder / promote / drag-drop). See
 * `PhotoSection.client.tsx` for the rendered UI that consumes this hook.
 */
export function usePhotoSection({
    locale,
    api,
    listingId,
    initialFeaturedImage = null,
    initialGallery = [],
    confirmRemoval,
    reportsToChip = true,
    gallery
}: UsePhotoSectionParams): UsePhotoSectionResult {
    const { t } = createTranslations(locale);
    const featuredInputRef = useRef<HTMLInputElement>(null);

    const [featuredItem, setFeaturedItem] = useState<AccommodationMediaItem | null>(() =>
        initialFeaturedImage ? legacyToDisplay(initialFeaturedImage, true) : null
    );
    const [coverProposal, setCoverProposal] = useState<ListingPhotoRow | null>(null);
    const [galleryItems, setGalleryItems] = useState<readonly AccommodationMediaItem[]>(() =>
        initialGallery.map((img) => legacyToDisplay(img, false))
    );

    const [isHydrated, setIsHydrated] = useState(false);
    const [mediaLoadSucceeded, setMediaLoadSucceeded] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [isCompressing, setIsCompressing] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<number | null>(null);
    const [opLoading, setOpLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isDragOverFeatured, setIsDragOverFeatured] = useState(false);

    // HOS-2495: the cap is the listing's photo allowance, read from the API
    // that enforces it — the same number step 7 uses, for every vertical.
    const {
        allowance,
        capView,
        galleryCap,
        isGalleryFull,
        isGalleryUploadOpen,
        isCoverUploadOpen,
        overCapIds,
        capUpsell,
        refreshAllowance
    } = usePhotoAllowance({ api, listingId, galleryItems, locale });

    // --- Hydrate from API on mount ---

    useEffect(() => {
        let cancelled = false;
        setMediaLoadSucceeded(false);

        api.listMedia({ id: listingId })
            .then((result) => {
                if (cancelled) return;
                if (!result.ok) {
                    webLogger.warn('[PhotoSection] listMedia failed:', result.error);
                    setIsHydrated(true);
                    return;
                }
                const { featured, gallery, proposal } = splitMediaRows(result.data.media);
                setFeaturedItem(featured);
                setCoverProposal(proposal);
                setGalleryItems(gallery);
                setMediaLoadSucceeded(true);
                setIsHydrated(true);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                webLogger.warn('[PhotoSection] listMedia error:', err);
                setIsHydrated(true);
            });

        return () => {
            cancelled = true;
        };
    }, [api, listingId]);

    const reloadMedia = useCallback(async () => {
        setOpLoading(true);
        const [result] = await Promise.all([api.listMedia({ id: listingId }), refreshAllowance()]);
        if (result.ok) {
            const { featured, gallery: items, proposal } = splitMediaRows(result.data.media);
            setFeaturedItem(featured);
            setCoverProposal(proposal);
            setGalleryItems(items);
        }
        setOpLoading(false);
    }, [api, listingId, refreshAllowance]);

    /** Tells the chip of the page, unless its state belongs to a save bar. */
    const reportSave = useCallback(
        (state: EditorAutoSaveState) => {
            if (reportsToChip) reportEditorAutoSave(state);
        },
        [reportsToChip]
    );

    const reportUploadError = useCallback((message: string) => {
        setError(message);
        addToast({ type: 'error', message });
    }, []);

    /** Report a failed `addMedia` call (HOS-724; see `describeAddMediaError`). */
    const reportAddMediaError = useCallback(
        (error: ApiError) => {
            const { message, limit } = describeAddMediaError({ error, locale, t });
            setError(message);
            if (!limit) {
                addToast({ type: 'error', message });
                return;
            }
            // HOS-2677: the add-on leads when the catalog sells one for the cap hit; the
            // plan-only toast is what `withLimitAddonOffer` falls back to on any failure.
            void withLimitAddonOffer({ payload: limit, details: error.details, locale }).then(
                (led) =>
                    addToast({
                        type: 'error',
                        message,
                        action: led.action,
                        secondaryAction: led.secondaryAction
                    })
            );
        },
        [locale, t]
    );

    // --- Featured image ---

    const processFeaturedFile = useCallback(
        async (file: File) => {
            const typeError = validatePhotoFileType(file, t);
            if (typeError) {
                reportUploadError(typeError);
                return;
            }

            setError(null);

            // HOS-332: compress before the size check; a failed compression
            // falls back to the original file and never blocks the upload.
            setIsCompressing(true);
            const compression = await compressImageForUpload({ file });
            setIsCompressing(false);

            const uploadFile = compression.file;
            const sizeError = validatePhotoFileSize(uploadFile, t);
            if (sizeError) {
                reportUploadError(
                    isCompressionUnavailable(compression)
                        ? buildCompressionUnsupportedTooLargeMessage(t)
                        : sizeError
                );
                return;
            }

            setIsUploading(true);
            setUploadProgress(0);
            // HOS-2489: an upload is a save; the shell chip says so. No chip
            // retry: a failed upload needs the file picked again.
            reportSave({ status: 'saving' });
            let saved = false;

            try {
                const uploaded = await api.uploadImage({
                    file: uploadFile,
                    listingId,
                    role: 'featured',
                    onProgress: setUploadProgress
                });

                // HOS-803: ONE request. It creates the row already featured and
                // disposes of the previous cover in the same transaction, so an
                // owner at the gallery cap can still change their cover.
                const addResult = await api.addFeaturedMedia({
                    id: listingId,
                    body: {
                        url: uploaded.url,
                        publicId: uploaded.publicId
                    }
                });

                if (!addResult.ok) {
                    reportAddMediaError(addResult.error);
                    return;
                }

                const { media: newRow } = addResult.data;
                saved = true;

                setCoverProposal(newRow.isCoverProposal ? newRow : null);
                if (!newRow.isCoverProposal) setFeaturedItem(mediaRowToItem(newRow));
            } catch (err) {
                reportUploadError(
                    describeUploadEntityError({
                        err,
                        t,
                        fallback: t(
                            'host.properties.editor.photo.uploadFailed',
                            'Error al subir la imagen'
                        )
                    })
                );
            } finally {
                reportSave(saved ? { status: 'saved', savedAt: new Date() } : { status: 'error' });
                setIsUploading(false);
                setUploadProgress(null);
                if (featuredInputRef.current) {
                    featuredInputRef.current.value = '';
                }
                // A cover change can change `coverAllowed`; re-read the allowance.
                void refreshAllowance();
            }
        },
        [api, listingId, t, reportSave, reportUploadError, reportAddMediaError, refreshAllowance]
    );

    const handleFeaturedSelect = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (!file) return;
            void processFeaturedFile(file);
        },
        [processFeaturedFile]
    );

    const handleFeaturedDrop = useCallback(
        (e: React.DragEvent<HTMLButtonElement>) => {
            e.preventDefault();
            setIsDragOverFeatured(false);
            if (isUploading || isCompressing || opLoading || !isCoverUploadOpen) return;
            const file = e.dataTransfer.files?.[0];
            if (!file) return;
            void processFeaturedFile(file);
        },
        [processFeaturedFile, isUploading, isCompressing, opLoading, isCoverUploadOpen]
    );

    const handleFeaturedDragOver = useCallback((e: React.DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setIsDragOverFeatured(true);
    }, []);

    const handleFeaturedDragLeave = useCallback(() => setIsDragOverFeatured(false), []);

    // --- Gallery ---

    const galleryUpload = useGalleryUpload({
        locale,
        api,
        listingId,
        galleryCap,
        galleryCount: galleryItems.length,
        isGalleryUploadOpen,
        isBusy: isUploading || isCompressing || opLoading,
        setGalleryItems,
        setError,
        setIsUploading,
        setIsCompressing,
        setUploadProgress,
        reportSave,
        reportUploadError,
        reportAddMediaError,
        refreshAllowance,
        ...gallery
    });

    const {
        handleFeaturedRemove,
        handleGalleryRemove,
        handlePromoteToFeatured,
        handleMoveUp,
        handleMoveDown,
        handleReorderGallery,
        handleUpdateMediaText
    } = usePhotoGalleryMutations({
        api,
        listingId,
        t,
        featuredItem,
        galleryItems,
        isHydrated,
        setFeaturedItem,
        setCoverProposal,
        setGalleryItems,
        setError,
        setOpLoading,
        reportUploadError,
        confirmRemoval,
        onUsageChanged: refreshAllowance,
        reportsToChip
    });

    const anyOpInFlight = isUploading || isCompressing || opLoading;
    const opsReady = isHydrated;

    return {
        ...galleryUpload,
        reloadMedia,
        featuredItem,
        coverProposal,
        galleryItems,
        isUploading,
        isCompressing,
        uploadProgress,
        error,
        isDragOverFeatured,
        isGalleryFull,
        allowance,
        capView,
        overCapIds,
        isGalleryUploadOpen,
        isCoverUploadOpen,
        capUpsell,
        opsReady,
        mediaLoadSucceeded,
        anyOpInFlight,
        featuredInputRef,
        handleFeaturedSelect,
        handleFeaturedDrop,
        handleFeaturedDragOver,
        handleFeaturedDragLeave,
        handleFeaturedRemove,
        handleGalleryRemove,
        handlePromoteToFeatured,
        handleMoveUp,
        handleMoveDown,
        handleReorderGallery,
        handleUpdateMediaText
    };
}
