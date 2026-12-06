/**
 * useRefusedAddHandling — what a gallery does when the API refuses a photo that
 * was ALREADY uploaded to Cloudinary (HOS-2785).
 *
 * The gallery flow is upload → register. A refusal at the second step used to
 * show one generic message and leave the uploaded file orphaned. This hook
 * gives the manager both halves of the answer:
 *  - `describeAddError`: a message chosen by the refusal's reason (403, 404,
 *    400, limit reached, ...) from the shared `common.apiError.*` catalog.
 *  - `discardUploadedAsset`: a best-effort delete of the uploaded asset through
 *    the existing admin media endpoint.
 */

import type { ApiErrorShape } from '@repo/i18n';
import * as React from 'react';
import { useMediaUpload } from '@/hooks/use-media-upload';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError, translateAdminApiError } from '@/lib/errors';

/** Return value of {@link useRefusedAddHandling}. */
export interface UseRefusedAddHandlingReturn {
    /**
     * Message for a refused add. An API refusal is translated by its reason;
     * any other error keeps the generic "could not add the photo" message.
     */
    readonly describeAddError: (error: unknown) => string;
    /**
     * Deletes the Cloudinary asset of a photo whose registration was refused,
     * and only when the API answered a 4xx: the request was rejected, so no row
     * exists. A network error, a timeout or a 5xx leaves the asset alone, since
     * the row may have been created. Best effort: a failed cleanup never throws,
     * so it cannot replace the refusal message the user is about to read.
     */
    readonly discardUploadedAsset: (input: {
        readonly publicId: string;
        readonly error: unknown;
    }) => Promise<void>;
}

/**
 * Builds the refusal helpers for a listing gallery.
 *
 * @returns The message and cleanup helpers.
 */
export function useRefusedAddHandling(): UseRefusedAddHandlingReturn {
    const { t } = useTranslations();
    const { deleteImage } = useMediaUpload();

    const describeAddError = React.useCallback(
        (error: unknown): string => {
            const fallback = t('admin-pages.gallery.errors.addFailed');
            if (!isApiError(error)) return fallback;
            return translateAdminApiError({ error: error as ApiErrorShape, t, fallback });
        },
        [t]
    );

    const discardUploadedAsset = React.useCallback(
        async ({ publicId, error }: { publicId: string; error: unknown }): Promise<void> => {
            if (!isApiError(error) || error.status < 400 || error.status > 499) return;
            try {
                await deleteImage.mutateAsync({ publicId });
            } catch {
                // Best effort by contract; see the return type's JSDoc.
            }
        },
        [deleteImage]
    );

    return { describeAddError, discardUploadedAsset };
}
