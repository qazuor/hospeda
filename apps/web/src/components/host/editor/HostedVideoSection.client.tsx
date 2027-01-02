/**
 * @file HostedVideoSection.client.tsx
 * @description Own-MP4 upload block of the «Fotos» editor of every listing vertical
 * (accommodation HOS-2033, venue and experience HOS-3066).
 *
 * Shows transfer progress while the file is sent, then the processing and review state the
 * server reports (pending, approved, rejected). The server enforces every limit; the checks
 * here only fail fast. The owner can always delete, including after a plan downgrade.
 */

import {
    ACCOMMODATION_VIDEO_MAX_BYTES,
    ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS,
    ACCOMMODATION_VIDEO_MIME_TYPE
} from '@repo/media';
import type { ListingVideoAssetOwner } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button } from '@/components/account/ui';
import { MediaUploadStatus } from '@/components/account/ui/MediaManager';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    deleteListingVideo,
    getListingVideo,
    type ListingVideoVertical,
    uploadListingVideo
} from '@/lib/media/listing-video-api';
import styles from './HostedVideoSection.module.css';

/** Props of {@link HostedVideoSection}. */
export interface HostedVideoSectionProps {
    readonly locale: SupportedLocale;
    /** The listing's vertical; picks the API collection and the vertical's own wording. */
    readonly vertical: ListingVideoVertical;
    readonly listingId: string;
    /**
     * Renders inside the «Videos» card instead of drawing its own.
     * @default false
     */
    readonly embedded?: boolean;
}

type Phase = 'loading' | 'idle' | 'uploading' | 'processing' | 'removing';

const MB = Math.round(ACCOMMODATION_VIDEO_MAX_BYTES / (1024 * 1024));

/**
 * «This listing already has a video», in each vertical's own word for its listing. A map,
 * not a comparison on the vertical (G1b).
 */
const QUOTA_REACHED_COPY: Readonly<
    Record<ListingVideoVertical, { readonly key: string; readonly fallback: string }>
> = {
    accommodation: {
        key: 'host.properties.editor.hostedVideo.quotaReached',
        fallback: 'Esta propiedad ya tiene un video.'
    },
    venue: {
        key: 'host.properties.editor.hostedVideo.quotaReachedVenue',
        fallback: 'Este local ya tiene un video.'
    },
    experience: {
        key: 'host.properties.editor.hostedVideo.quotaReachedExperience',
        fallback: 'Esta experiencia ya tiene un video.'
    }
};

/** Own-MP4 block of the listing editor. */
export function HostedVideoSection({
    locale,
    vertical,
    listingId,
    embedded = false
}: HostedVideoSectionProps) {
    const { t, tPlural } = createTranslations(locale);
    const inputRef = useRef<HTMLInputElement>(null);
    const [phase, setPhase] = useState<Phase>('loading');
    const [video, setVideo] = useState<ListingVideoAssetOwner | null>(null);
    const [publiclyVisible, setPubliclyVisible] = useState(true);
    const [percent, setPercent] = useState(0);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        void getListingVideo({ vertical, listingId }).then((result) => {
            if (!alive) return;
            if (result.ok) {
                setVideo(result.data.video);
                setPubliclyVisible(result.data.publiclyVisible);
            }
            setPhase('idle');
        });
        return () => {
            alive = false;
        };
    }, [vertical, listingId]);

    const describeError = useCallback(
        (reason: string): string => {
            if (reason === 'ENTITLEMENT_REQUIRED' || reason === 'VIDEO_UPLOAD_NOT_ENTITLED') {
                return t(
                    'host.properties.editor.hostedVideo.notEntitled',
                    'Tu plan no incluye subir un video propio.'
                );
            }
            if (reason === 'VIDEO_QUOTA_REACHED') {
                const copy = QUOTA_REACHED_COPY[vertical];
                return t(copy.key, copy.fallback);
            }
            const params = { mb: MB, seconds: ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS };
            switch (reason) {
                case 'FILE_TOO_LARGE':
                    return t(
                        'host.properties.editor.hostedVideo.errors.FILE_TOO_LARGE',
                        'El video pesa demasiado.',
                        params
                    );
                case 'INVALID_TYPE':
                    return t(
                        'host.properties.editor.hostedVideo.errors.INVALID_TYPE',
                        'El archivo tiene que ser un video MP4.'
                    );
                case 'CORRUPT_FILE':
                    return t(
                        'host.properties.editor.hostedVideo.errors.CORRUPT_FILE',
                        'El archivo de video está dañado.'
                    );
                case 'DURATION_UNKNOWN':
                    return t(
                        'host.properties.editor.hostedVideo.errors.DURATION_UNKNOWN',
                        'No pudimos leer la duración del video.'
                    );
                case 'DURATION_TOO_LONG':
                    return tPlural(
                        'host.properties.editor.hostedVideo.errors.DURATION_TOO_LONG',
                        ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS,
                        params
                    );
                case 'RESOLUTION_TOO_LARGE':
                    return t(
                        'host.properties.editor.hostedVideo.errors.RESOLUTION_TOO_LARGE',
                        'La resolución del video es demasiado grande.'
                    );
                case 'MULTIPLE_VIDEO_TRACKS':
                    return t(
                        'host.properties.editor.hostedVideo.errors.MULTIPLE_VIDEO_TRACKS',
                        'El video tiene más de una pista de video.'
                    );
                case 'FRAGMENTED_MP4':
                    return t(
                        'host.properties.editor.hostedVideo.errors.FRAGMENTED_MP4',
                        'El video está en un formato fragmentado que no admitimos. Exportalo de nuevo como MP4 estándar.'
                    );
                case 'PROVIDER_VERIFICATION_FAILED':
                    return t(
                        'host.properties.editor.hostedVideo.errors.PROVIDER_VERIFICATION_FAILED',
                        'No pudimos verificar el video subido.'
                    );
                case 'PROVIDER_UPLOAD_FAILED':
                    return t(
                        'host.properties.editor.hostedVideo.errors.PROVIDER_UPLOAD_FAILED',
                        'No pudimos subir el video. Probá de nuevo.'
                    );
                default:
                    return t(
                        'host.properties.editor.hostedVideo.errors.generic',
                        'No pudimos subir el video. Probá de nuevo en un momento.'
                    );
            }
        },
        [t, tPlural, vertical]
    );

    const handleSelect = useCallback(
        async (event: React.ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setError(null);
            if (file.type !== ACCOMMODATION_VIDEO_MIME_TYPE) {
                setError(describeError('INVALID_TYPE'));
                return;
            }
            if (file.size > ACCOMMODATION_VIDEO_MAX_BYTES) {
                setError(describeError('FILE_TOO_LARGE'));
                return;
            }
            setPercent(0);
            setPhase('uploading');
            const result = await uploadListingVideo({
                file,
                vertical,
                listingId,
                onProgress: (value) => {
                    setPercent(value);
                    if (value >= 100) setPhase('processing');
                }
            });
            if (result.ok) {
                setVideo(result.data);
            } else {
                setError(describeError(result.reason));
            }
            setPhase('idle');
        },
        [vertical, listingId, describeError]
    );

    const handleRemove = useCallback(async () => {
        if (!video) return;
        setError(null);
        setPhase('removing');
        const result = await deleteListingVideo({ vertical, listingId, assetId: video.id });
        if (result.ok) {
            setVideo(null);
        } else {
            setError(describeError(result.reason));
        }
        setPhase('idle');
    }, [vertical, listingId, describeError, video]);

    const busy = phase !== 'idle';
    const status = video?.moderationState;

    return (
        <section
            className={embedded ? styles.embedded : styles.standalone}
            aria-busy={busy}
            data-testid="hosted-video-section"
        >
            <h3 className={styles.title}>
                {t('host.properties.editor.hostedVideo.title', 'Video propio (MP4)')}
            </h3>
            <p className={styles.description}>
                {tPlural(
                    'host.properties.editor.hostedVideo.description',
                    ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS,
                    { seconds: ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS, mb: MB }
                )}
            </p>

            {phase === 'uploading' && (
                <MediaUploadStatus
                    label={t(
                        'host.properties.editor.hostedVideo.uploading',
                        'Subiendo video… {{percent}}%',
                        { percent }
                    )}
                    progress={percent}
                />
            )}
            {phase === 'processing' && (
                <p
                    className={styles.hint}
                    role="status"
                >
                    {t('host.properties.editor.hostedVideo.processing', 'Verificando el video…')}
                </p>
            )}

            {video && video.previewUrl && video.posterUrl && (
                // biome-ignore lint/a11y/useMediaCaption: owner preview of their own clip, no captions exist.
                <video
                    className={styles.preview}
                    controls
                    preload="none"
                    playsInline
                    poster={video.posterUrl}
                    src={video.previewUrl}
                />
            )}
            {status === 'PENDING' && (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {t(
                        'host.properties.editor.hostedVideo.pendingReview',
                        'En revisión. Se publica cuando lo aprueben.'
                    )}
                </Alert>
            )}
            {status === 'APPROVED' && publiclyVisible && (
                <Alert
                    tone="success"
                    locale={locale}
                >
                    {t('host.properties.editor.hostedVideo.approved', 'Publicado.')}
                </Alert>
            )}
            {status === 'APPROVED' && !publiclyVisible && (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {t(
                        'host.properties.editor.hostedVideo.approvedHidden',
                        'Aprobado, pero tu plan actual no muestra videos propios.'
                    )}
                </Alert>
            )}
            {status === 'REJECTED' && (
                <Alert
                    tone="danger"
                    locale={locale}
                >
                    {video?.rejectionReason
                        ? t(
                              'host.properties.editor.hostedVideo.rejected',
                              'No fue aprobado: {{reason}}',
                              {
                                  reason: video.rejectionReason
                              }
                          )
                        : t(
                              'host.properties.editor.hostedVideo.rejectedNoReason',
                              'No fue aprobado.'
                          )}
                </Alert>
            )}
            {error && (
                <Alert
                    tone="danger"
                    locale={locale}
                >
                    {error}
                </Alert>
            )}

            <div className={styles.actions}>
                {video === null ? (
                    <Button
                        type="button"
                        disabled={busy}
                        onClick={() => inputRef.current?.click()}
                    >
                        {t('host.properties.editor.hostedVideo.choose', 'Elegir video')}
                    </Button>
                ) : (
                    <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={handleRemove}
                    >
                        {phase === 'removing'
                            ? t('host.properties.editor.hostedVideo.removing', 'Eliminando…')
                            : t('host.properties.editor.hostedVideo.remove', 'Eliminar video')}
                    </Button>
                )}
            </div>
            {video !== null && (
                <p className={styles.hint}>
                    {t(
                        'host.properties.editor.hostedVideo.replaceHint',
                        'Para cambiarlo, primero eliminá el actual.'
                    )}
                </p>
            )}
            <input
                ref={inputRef}
                className={styles.fileInput}
                type="file"
                accept={ACCOMMODATION_VIDEO_MIME_TYPE}
                data-testid="hosted-video-input"
                onChange={handleSelect}
                tabIndex={-1}
            />
        </section>
    );
}
