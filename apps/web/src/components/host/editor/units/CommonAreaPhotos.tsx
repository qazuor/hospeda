/**
 * @file CommonAreaPhotos.tsx
 * @description The photos of the form of a common area (HOS-55): the ones of the general gallery
 * to choose from, and the button to upload more.
 */

import { getMediaUrl } from '@repo/media';
import { useRef } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { StatusPill } from '@/components/account/ui/StatusPill';
import type { AccommodationMediaRow } from '@/lib/api/endpoints-protected';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './CommonAreas.module.css';

const ROOT = 'accommodation-units.editor.areas.photos';

/** The photos that show a part of the listing can be in an area: never its cover. */
export function selectablePhotos(
    photos: readonly AccommodationMediaRow[]
): readonly AccommodationMediaRow[] {
    return photos.filter((photo) => !photo.isFeatured && !photo.isCoverProposal);
}

/** The first approved photo of an area, in the order of the gallery. */
export function areaCoverUrl({
    photos,
    mediaIds
}: {
    readonly photos: readonly AccommodationMediaRow[] | null;
    readonly mediaIds: readonly string[];
}): string | undefined {
    return photos?.find(
        (photo) => photo.moderationState === 'APPROVED' && mediaIds.includes(photo.id)
    )?.url;
}

/** Props of {@link CommonAreaPhotos}. */
export interface CommonAreaPhotosProps {
    readonly locale: SupportedLocale;
    /** The general gallery. `null` when it could not be read. */
    readonly photos: readonly AccommodationMediaRow[] | null;
    readonly selected: readonly string[];
    /** The name of the other area each photo is in, by photo id. */
    readonly otherAreaByPhoto: ReadonlyMap<string, string>;
    readonly isUploading: boolean;
    readonly isDisabled: boolean;
    readonly errors: readonly string[];
    readonly onToggle: (id: string) => void;
    readonly onFiles: (files: readonly File[]) => void;
    readonly onRetry: () => void;
}

/**
 * The photo chooser of an area.
 *
 * @param props - See {@link CommonAreaPhotosProps}.
 */
export function CommonAreaPhotos({
    locale,
    photos,
    selected,
    otherAreaByPhoto,
    isUploading,
    isDisabled,
    errors,
    onToggle,
    onFiles,
    onRetry
}: CommonAreaPhotosProps) {
    const { t } = createTranslations(locale);
    const inputRef = useRef<HTMLInputElement>(null);
    const shown = selectablePhotos(photos ?? []);

    return (
        <fieldset className={styles.photos}>
            <legend className={styles.legend}>{t(`${ROOT}.title`)}</legend>
            <p className={styles.help}>{t(`${ROOT}.help`)}</p>
            {photos === null ? (
                <ErrorState
                    variant="inline"
                    locale={locale}
                    title={t(`${ROOT}.loadError`)}
                    onRetry={onRetry}
                />
            ) : shown.length === 0 ? (
                <p className={styles.help}>{t(`${ROOT}.none`)}</p>
            ) : (
                <ul className={styles.grid}>
                    {shown.map((photo, index) => {
                        const other = otherAreaByPhoto.get(photo.id);
                        const name =
                            photo.alt ||
                            photo.caption ||
                            t(`${ROOT}.choose`, undefined, { number: index + 1 });
                        return (
                            <li key={photo.id}>
                                <label className={styles.photo}>
                                    <img
                                        className={styles.thumb}
                                        src={getMediaUrl(photo.url, { preset: 'thumbnail' })}
                                        alt={name}
                                        width={96}
                                        height={96}
                                        loading="lazy"
                                    />
                                    <input
                                        type="checkbox"
                                        className={styles.check}
                                        checked={selected.includes(photo.id)}
                                        aria-disabled={isDisabled || undefined}
                                        onChange={() => {
                                            if (!isDisabled) onToggle(photo.id);
                                        }}
                                    />
                                    {other ? (
                                        <span className={styles.note}>
                                            {t(`${ROOT}.inOther`, undefined, { name: other })}
                                        </span>
                                    ) : null}
                                    {photo.moderationState === 'APPROVED' ? null : (
                                        <StatusPill
                                            tone={
                                                photo.moderationState === 'REJECTED'
                                                    ? 'danger'
                                                    : 'warning'
                                            }
                                        >
                                            {t(
                                                `${ROOT}.state.${photo.moderationState === 'REJECTED' ? 'REJECTED' : 'PENDING'}`
                                            )}
                                        </StatusPill>
                                    )}
                                </label>
                            </li>
                        );
                    })}
                </ul>
            )}
            {errors.map((message) => (
                <Alert
                    key={message}
                    tone="danger"
                    locale={locale}
                >
                    {message}
                </Alert>
            ))}
            <Button
                variant="secondary"
                loading={isUploading}
                aria-disabled={isDisabled || undefined}
                onClick={() => {
                    if (!isDisabled) inputRef.current?.click();
                }}
            >
                {t(`${ROOT}.${isUploading ? 'uploading' : 'upload'}`)}
            </Button>
            <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                multiple
                className={styles.fileInput}
                aria-label={t(`${ROOT}.upload`)}
                disabled={isDisabled || isUploading}
                onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.target.value = '';
                    onFiles(files);
                }}
            />
        </fieldset>
    );
}
