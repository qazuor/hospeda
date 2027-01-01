/**
 * @file use-area-photos.ts
 * @description Uploading photos from the form of a common area (HOS-55). They are photos of the
 * general gallery; the ones of an area that already exists are in it from the start.
 */

import { useState } from 'react';
import { commonAreasApi } from '@/lib/api/common-area-endpoints';
import { type AccommodationMediaRow, accommodationMediaApi } from '@/lib/api/endpoints-protected';
import { translateApiError } from '@/lib/api-errors';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { compressImageForUpload, isCompressionUnavailable } from '@/lib/media/compress-image';
import { uploadEntityImage } from '@/lib/media/upload-entity';
import { describeUploadEntityError } from '@/lib/media/upload-entity-error';
import {
    buildCompressionUnsupportedTooLargeMessage,
    validatePhotoFileSize,
    validatePhotoFileType
} from '../photo-section-helpers';
import { mayHaveHappened } from './unit-write-outcome';

const ROOT = 'accommodation-units.editor.areas.photos';

/** What the upload of one file left. */
type Upload = { readonly media: AccommodationMediaRow } | { readonly message: string };

/**
 * The upload of photos of the form of an area.
 *
 * @param input.locale - Page locale
 * @param input.accommodationId - The complex or hotel
 * @param input.onUploaded - A photo is in the gallery, and in the area when `areaId` was given
 */
export function useAreaPhotoUpload({
    locale,
    accommodationId,
    onUploaded
}: {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly onUploaded: (input: {
        readonly media: AccommodationMediaRow;
        readonly areaId: string | null;
    }) => void;
}) {
    const { t } = createTranslations(locale);
    const [isUploading, setIsUploading] = useState(false);
    const [errors, setErrors] = useState<readonly string[]>([]);

    async function uploadOne(file: File, areaId: string | null): Promise<Upload> {
        const typeError = validatePhotoFileType(file, t);
        if (typeError) return { message: typeError };
        const compression = await compressImageForUpload({ file });
        const sizeError = validatePhotoFileSize(compression.file, t);
        if (sizeError) {
            return {
                message: isCompressionUnavailable(compression)
                    ? buildCompressionUnsupportedTooLargeMessage(t)
                    : sizeError
            };
        }
        const fallback = t(`${ROOT}.uploadError`, undefined, { name: file.name });
        let uploaded: Awaited<ReturnType<typeof uploadEntityImage>>;
        try {
            uploaded = await uploadEntityImage({
                file: compression.file,
                entityType: 'accommodation',
                entityId: accommodationId,
                role: 'gallery'
            });
        } catch (err) {
            return { message: describeUploadEntityError({ err, t, fallback }) };
        }
        const { url, publicId } = uploaded;
        const added = await commonAreasApi.addPhoto({
            accommodationId,
            url,
            publicId,
            ...(areaId === null ? {} : { areaId })
        });
        if (added.ok) return { media: added.data.media };
        if (!mayHaveHappened(added.error)) {
            return { message: translateApiError({ error: added.error, locale, fallback }) };
        }
        // Without an answer the gallery tells whether the photo is there.
        const now = await accommodationMediaApi.listMedia({ id: accommodationId });
        const media = now.ok ? now.data.media.find((row) => row.url === url) : undefined;
        return media
            ? { media }
            : { message: t(`${ROOT}.uploadUnconfirmed`, undefined, { name: file.name }) };
    }

    /** Uploads the files one after the other and tells the ones that did not make it. */
    async function upload({
        files,
        areaId
    }: {
        readonly files: readonly File[];
        readonly areaId: string | null;
    }): Promise<void> {
        if (files.length === 0) return;
        setIsUploading(true);
        setErrors([]);
        const failed: string[] = [];
        for (const file of files) {
            const result = await uploadOne(file, areaId);
            if ('media' in result) onUploaded({ media: result.media, areaId });
            else failed.push(result.message);
        }
        setErrors([...new Set(failed)]);
        setIsUploading(false);
    }

    return { isUploading, errors, upload };
}
