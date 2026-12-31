/**
 * @file use-gallery-upload.ts
 * @description Adding photos to the gallery of the photo editor, one file or several, by picking or
 * dropping them. Split out of `use-photo-section.ts`, which owns the state both of them change.
 */

import { useCallback, useRef, useState } from 'react';
import type { EditorAutoSaveState } from '@/components/account/editor-shell/editor-auto-save-signal';
import type { ListingPhotoApi } from '@/lib/api/listing-photo-api';
import type { AccommodationMediaItem, ApiError } from '@/lib/api/types';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { compressImageForUpload, isCompressionUnavailable } from '@/lib/media/compress-image';
import { describeUploadEntityError, UploadEntityError } from '@/lib/media/upload-entity-error';
import {
    buildCapExceededOnSelectMessage,
    buildCompressionUnsupportedTooLargeMessage,
    mediaRowToItem,
    validatePhotoFileSize,
    validatePhotoFileType
} from './photo-section-helpers';
import {
    type GalleryUploadOptions,
    isPlanLimitReached,
    type UploadBatchProgress,
    type UsePhotoSectionResult
} from './photo-section-model';

/** Why a file has no answer yet: the batch stopped before its turn. */
const NOT_SENT = new Error('The batch stopped before this file');

/** Params of {@link useGalleryUpload}. */
export interface UseGalleryUploadParams extends GalleryUploadOptions {
    readonly locale: SupportedLocale;
    readonly api: ListingPhotoApi;
    readonly listingId: string;
    readonly galleryCap: number;
    /** How many photos the gallery has. */
    readonly galleryCount: number;
    readonly isGalleryUploadOpen: boolean;
    /** Another photo operation is running. */
    readonly isBusy: boolean;
    readonly setGalleryItems: React.Dispatch<
        React.SetStateAction<readonly AccommodationMediaItem[]>
    >;
    readonly setError: (message: string | null) => void;
    readonly setIsUploading: (value: boolean) => void;
    readonly setIsCompressing: (value: boolean) => void;
    readonly setUploadProgress: (value: number | null) => void;
    readonly reportSave: (state: EditorAutoSaveState) => void;
    readonly reportUploadError: (message: string) => void;
    readonly reportAddMediaError: (error: ApiError) => void;
    readonly refreshAllowance: () => Promise<void>;
}

/** The part of the section's result that adds photos to the gallery. */
export type UseGalleryUploadResult = Pick<
    UsePhotoSectionResult,
    | 'uploadBatch'
    | 'isDragOverGallery'
    | 'galleryInputRef'
    | 'handleGallerySelect'
    | 'handleGalleryDrop'
    | 'handleGalleryDragOver'
    | 'handleGalleryDragLeave'
>;

/**
 * Uploads files to the gallery, one after the other.
 *
 * @param params - See {@link UseGalleryUploadParams}.
 */
export function useGalleryUpload({
    locale,
    api,
    listingId,
    galleryCap,
    galleryCount,
    isGalleryUploadOpen,
    isBusy,
    setGalleryItems,
    setError,
    setIsUploading,
    setIsCompressing,
    setUploadProgress,
    reportSave,
    reportUploadError,
    reportAddMediaError,
    refreshAllowance,
    explainsUploadLimit = false,
    onBatchEnd
}: UseGalleryUploadParams): UseGalleryUploadResult {
    const { t, tPlural } = createTranslations(locale);
    const galleryInputRef = useRef<HTMLInputElement>(null);
    const [uploadBatch, setUploadBatch] = useState<UploadBatchProgress | null>(null);
    const [isDragOverGallery, setIsDragOverGallery] = useState(false);

    const processGalleryFiles = useCallback(
        async (files: readonly File[]) => {
            if (files.length === 0 || !isGalleryUploadOpen) return;

            const remainingSlots = galleryCap - galleryCount;
            if (files.length > remainingSlots) {
                reportUploadError(
                    buildCapExceededOnSelectMessage({
                        selectedCount: files.length,
                        remainingSlots,
                        cap: galleryCap,
                        t,
                        tPlural
                    })
                );
                return;
            }

            for (const file of files) {
                const typeError = validatePhotoFileType(file, t);
                if (typeError) {
                    reportUploadError(typeError);
                    return;
                }
            }

            setError(null);

            // HOS-332: compress the whole batch (concurrently) BEFORE the size
            // check, mirroring `processFeaturedFile`.
            setIsCompressing(true);
            const compressions = await Promise.all(
                files.map((file) => compressImageForUpload({ file }))
            );
            setIsCompressing(false);

            for (const compression of compressions) {
                const sizeError = validatePhotoFileSize(compression.file, t);
                if (sizeError) {
                    reportUploadError(
                        isCompressionUnavailable(compression)
                            ? buildCompressionUnsupportedTooLargeMessage(t)
                            : sizeError
                    );
                    return;
                }
            }

            setIsUploading(true);
            reportSave({ status: 'saving' });
            let allSaved = true;
            const outcomes: { name: string; error: unknown }[] = files.map(({ name }) => ({
                name,
                error: NOT_SENT
            }));
            const settle = (index: number, error: unknown) => {
                outcomes[index] = { name: files[index]?.name ?? '', error };
            };

            for (let index = 0; index < compressions.length; index += 1) {
                const file = compressions[index]?.file;
                if (!file) continue;
                setUploadProgress(0);
                setUploadBatch(
                    files.length > 1 ? { current: index + 1, total: files.length } : null
                );

                try {
                    const uploaded = await api.uploadImage({
                        file,
                        listingId,
                        role: 'gallery',
                        onProgress: setUploadProgress
                    });

                    const addResult = await api.addMedia({
                        id: listingId,
                        body: {
                            url: uploaded.url,
                            publicId: uploaded.publicId
                        }
                    });

                    if (!addResult.ok) {
                        allSaved = false;
                        settle(index, addResult.error);
                        reportAddMediaError(addResult.error);
                        // HOS-724: at the cap every remaining file would fail
                        // the same way; stop after one toast.
                        if (isPlanLimitReached(addResult.error)) {
                            break;
                        }
                        continue;
                    }

                    setGalleryItems((prev) => [...prev, mediaRowToItem(addResult.data.media)]);
                    settle(index, null);
                } catch (err) {
                    allSaved = false;
                    settle(index, err);
                    // HOS-2495: the upload itself is capped too (step 7 on
                    // upload-entity). At the cap every remaining file would be
                    // refused the same way, so stop after one message.
                    const isLimit =
                        err instanceof UploadEntityError &&
                        err.status === 403 &&
                        err.code === 'LIMIT_REACHED';
                    if (isLimit && explainsUploadLimit) {
                        const { status = 403, code, details, message } = err;
                        reportAddMediaError({ status, code, details, message });
                    } else {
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
                    }
                    if (isLimit) {
                        break;
                    }
                }
            }

            // The batch changed `used` (and maybe `hiddenCount`): re-read it.
            void refreshAllowance();

            reportSave(allSaved ? { status: 'saved', savedAt: new Date() } : { status: 'error' });
            setIsUploading(false);
            setUploadProgress(null);
            setUploadBatch(null);
            onBatchEnd?.(outcomes);
            if (galleryInputRef.current) {
                galleryInputRef.current.value = '';
            }
        },
        [
            api,
            listingId,
            galleryCap,
            galleryCount,
            isGalleryUploadOpen,
            t,
            tPlural,
            reportSave,
            explainsUploadLimit,
            onBatchEnd,
            reportUploadError,
            reportAddMediaError,
            refreshAllowance,
            setGalleryItems,
            setError,
            setIsUploading,
            setIsCompressing,
            setUploadProgress
        ]
    );

    const handleGallerySelect = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            const files = Array.from(e.target.files ?? []);
            void processGalleryFiles(files);
        },
        [processGalleryFiles]
    );

    const handleGalleryDrop = useCallback(
        (e: React.DragEvent<HTMLButtonElement>) => {
            e.preventDefault();
            setIsDragOverGallery(false);
            if (isBusy) return;
            const files = Array.from(e.dataTransfer.files ?? []);
            void processGalleryFiles(files);
        },
        [processGalleryFiles, isBusy]
    );

    const handleGalleryDragOver = useCallback((e: React.DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setIsDragOverGallery(true);
    }, []);

    const handleGalleryDragLeave = useCallback(() => setIsDragOverGallery(false), []);

    return {
        uploadBatch,
        isDragOverGallery,
        galleryInputRef,
        handleGallerySelect,
        handleGalleryDrop,
        handleGalleryDragOver,
        handleGalleryDragLeave
    };
}
