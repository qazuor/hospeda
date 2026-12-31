/**
 * @file UnitGroupPhotos.client.tsx
 * @description The photos of a group of identical units (HOS-55). Each change is saved at once,
 * apart from the form of the group. The first photo guests can see is the cover of the group.
 */

import { DEFAULT_ENTITY_MAX_FILE_SIZE_MB } from '@repo/media';
import type { AccommodationFamily, UnitNoun } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import {
    Alert,
    ErrorState,
    MediaDropzone,
    PhotoGrid,
    StatusPill,
    TextLink,
    useConfirm
} from '@/components/account/ui';
import type { AccommodationMediaItem } from '@/lib/api/types';
import { buildFieldId } from '@/lib/forms/build-field-id';
import { photoRemovalConfirmRequest } from '@/lib/forms/confirm-photo-removal';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { joinList } from '@/lib/units/unit-beds';
import { buildUrl } from '@/lib/urls';
import { addToast } from '@/store/toast-store';
import { PhotoUploadStatus } from '../PhotoUploadStatus';
import { isPubliclyListed } from '../photo-cap-view';
import type { UploadOutcome } from '../photo-section-model';
import { SortablePhotoGallery } from '../SortablePhotoGallery.client';
import { usePhotoSection } from '../use-photo-section';
import styles from './UnitGroupPhotos.module.css';
import { createUnitGroupPhotoApi, UnconfirmedPhotoError } from './unit-group-photo-api';
import { readUnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor.photos';
const NO_PHOTOS: readonly never[] = [];

/** Props of {@link UnitGroupPhotos}. */
export interface UnitGroupPhotosProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
    /** The group. `null` while it is not saved: a photo needs a group to be in. */
    readonly groupId: string | null;
    /** The prefix of the ids of the page, for the links that point to a field. */
    readonly idPrefix: string;
    /** Tells when a change of the photos starts and ends. Keep it stable between renders. */
    readonly onBusyChange?: (isBusy: boolean) => void;
}

type GalleryProps = Pick<
    UnitGroupPhotosProps,
    'locale' | 'accommodationId' | 'unitNoun' | 'onBusyChange'
> & { readonly groupId: string; readonly onRetry: () => void };

/** How the files of the last batch ended, by name. */
type BatchSummary = Readonly<Record<'saved' | 'failed' | 'unconfirmed', readonly string[]>>;

/** Sorts the files of a batch by how they ended. */
function summarize(outcomes: readonly UploadOutcome[]): BatchSummary {
    const names = (kind: keyof BatchSummary): string[] =>
        outcomes
            .filter(({ error }) => {
                if (error === null) return kind === 'saved';
                return kind === (error instanceof UnconfirmedPhotoError ? 'unconfirmed' : 'failed');
            })
            .map(({ name }) => name);
    return { saved: names('saved'), failed: names('failed'), unconfirmed: names('unconfirmed') };
}

/** The photos of a saved group. */
function UnitGroupGallery({
    locale,
    accommodationId,
    unitNoun,
    groupId,
    onBusyChange,
    onRetry
}: GalleryProps) {
    const { t, tPlural } = createTranslations(locale);
    const [summary, setSummary] = useState<BatchSummary | null>(null);
    const [failures, setFailures] = useState(0);
    const handledFailures = useRef(0);

    const api = useMemo(() => {
        const { t: tell } = createTranslations(locale);
        return createUnitGroupPhotoApi({
            groupId,
            unitNoun,
            locale,
            events: {
                onSaved: (change) => {
                    // What the last batch said is about photos that may not be there now.
                    setSummary(null);
                    addToast({ type: 'success', message: tell(`${ROOT}.done.${change}`) });
                },
                onFailed: () => setFailures((count) => count + 1)
            }
        });
    }, [groupId, unitNoun, locale]);

    const gallery = useMemo(() => {
        const { t: tell } = createTranslations(locale);
        return {
            explainsUploadLimit: true,
            onBatchEnd: (outcomes: readonly UploadOutcome[]) => {
                const next = summarize(outcomes);
                if (next.saved.length === outcomes.length) {
                    const key = outcomes.length === 1 ? 'one' : 'many';
                    addToast({ type: 'success', message: tell(`${ROOT}.done.${key}`) });
                } else if (outcomes.length > 1) {
                    // The error of a single file already says it all.
                    setSummary(next);
                }
            }
        };
    }, [locale]);

    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    const confirmRemoval = useCallback(() => {
        const { t: tell } = createTranslations(locale);
        return askConfirm(photoRemovalConfirmRequest({ t: tell }));
    }, [askConfirm, locale]);

    const photos = usePhotoSection({
        locale,
        api,
        listingId: accommodationId,
        initialFeaturedImage: null,
        initialGallery: NO_PHOTOS,
        confirmRemoval,
        // That chip tells about the form, which has a save bar.
        reportsToChip: false,
        gallery
    });
    const { galleryItems: items, capView, overCapIds, anyOpInFlight, reloadMedia } = photos;

    useEffect(() => {
        onBusyChange?.(anyOpInFlight);
    }, [onBusyChange, anyOpInFlight]);

    // After a failure the photos on the screen may be old: another tab may have changed them.
    useEffect(() => {
        if (anyOpInFlight || failures === handledFailures.current) return;
        handledFailures.current = failures;
        void reloadMedia();
    }, [anyOpInFlight, failures, reloadMedia]);

    if (photos.opsReady && !photos.mediaLoadSucceeded) {
        return (
            <ErrorState
                variant="inline"
                locale={locale}
                title={t(`${ROOT}.error.load`)}
                onRetry={onRetry}
            />
        );
    }

    const coverId = items.find((item) => isPubliclyListed(item) && !overCapIds.has(item.id))?.id;
    const renderLabel = (item: AccommodationMediaItem) => {
        if (item.id === coverId) {
            return (
                <StatusPill
                    tone="info"
                    className={styles.state}
                >
                    {t(`${ROOT}.cover`)}
                </StatusPill>
            );
        }
        if (isPubliclyListed(item)) return null;
        const isRejected = item.moderationState === 'REJECTED';
        return (
            <StatusPill
                tone={isRejected ? 'danger' : 'warning'}
                className={styles.state}
            >
                {t(`${ROOT}.state.${isRejected ? 'REJECTED' : 'PENDING'}`)}
            </StatusPill>
        );
    };
    const isFull = photos.isGalleryFull && capView.kind === 'limited';
    const { capUpsell } = photos;
    const showsNotice = capView.kind !== 'none' && (overCapIds.size > 0 || isFull);

    return (
        <>
            {confirmDialog}
            {capView.kind === 'limited' ? (
                <p className={styles.count}>
                    {tPlural(`${ROOT}.count`, capView.cap, {
                        used: items.length,
                        count: capView.cap
                    })}
                </p>
            ) : null}
            {capView.kind === 'none' ? (
                <p className={styles.help}>
                    {t('host.properties.editor.section.photosDescriptionNoPlan')}{' '}
                    <TextLink
                        href={buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE.owner })}
                    >
                        {t('host.properties.editor.section.photosPlansCta')}
                    </TextLink>
                </p>
            ) : null}
            {capView.kind === 'failed' ? (
                <p className={styles.help}>
                    {t('host.properties.editor.section.photosDescriptionError')}
                </p>
            ) : null}
            {photos.opsReady && items.length === 0 ? (
                <p className={styles.help}>{t(`${ROOT}.needed`)}</p>
            ) : null}

            <PhotoUploadStatus
                locale={locale}
                isCompressing={photos.isCompressing}
                isUploading={photos.isUploading}
                progress={photos.uploadProgress}
                batch={photos.uploadBatch}
            />
            {photos.error ? (
                <Alert
                    tone="danger"
                    locale={locale}
                >
                    {photos.error}
                </Alert>
            ) : null}
            {summary ? (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {(['saved', 'failed', 'unconfirmed'] as const).map((kind) =>
                        summary[kind].length > 0 ? (
                            <span
                                key={kind}
                                className={styles.line}
                            >
                                {t(`${ROOT}.batch.${kind}`, undefined, {
                                    names: joinList({ items: summary[kind], locale })
                                })}
                            </span>
                        ) : null
                    )}
                </Alert>
            ) : null}
            {showsNotice ? (
                <Alert
                    tone="warning"
                    locale={locale}
                    action={
                        capUpsell ? (
                            <span className={styles.links}>
                                <TextLink href={capUpsell.action.href}>
                                    {capUpsell.action.label}
                                </TextLink>
                                {capUpsell.secondaryAction ? (
                                    <TextLink href={capUpsell.secondaryAction.href}>
                                        {capUpsell.secondaryAction.label}
                                    </TextLink>
                                ) : null}
                            </span>
                        ) : undefined
                    }
                >
                    {overCapIds.size > 0
                        ? tPlural('account.listingPhotos.overCapSummary', overCapIds.size, {
                              count: overCapIds.size
                          })
                        : t(`${ROOT}.full`, undefined, { max: capView.cap ?? 0 })}
                </Alert>
            ) : null}

            <PhotoGrid ariaLabel={t(`${ROOT}.title`)}>
                <SortablePhotoGallery
                    locale={locale}
                    items={items}
                    disabled={anyOpInFlight || !photos.opsReady}
                    onRemove={photos.handleGalleryRemove}
                    onMoveUp={photos.handleMoveUp}
                    onMoveDown={photos.handleMoveDown}
                    onReorder={photos.handleReorderGallery}
                    onUpdateMetadata={photos.handleUpdateMediaText}
                    overCapIds={overCapIds}
                    renderLabel={renderLabel}
                />
                {isFull || capView.kind === 'none' ? null : (
                    <MediaDropzone
                        variant="tile"
                        title={t(`${ROOT}.add`)}
                        isDragOver={photos.isDragOverGallery}
                        disabled={anyOpInFlight || !photos.opsReady || !photos.isGalleryUploadOpen}
                        onPick={() => photos.galleryInputRef.current?.click()}
                        onDrop={(event) => {
                            setSummary(null);
                            photos.handleGalleryDrop(event);
                        }}
                        onDragOver={photos.handleGalleryDragOver}
                        onDragLeave={photos.handleGalleryDragLeave}
                    />
                )}
            </PhotoGrid>
            <input
                ref={photos.galleryInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                multiple={capView.kind !== 'limited' || capView.cap - items.length > 1}
                className={styles.fileInput}
                aria-label={t(`${ROOT}.add`)}
                disabled={isFull || !photos.isGalleryUploadOpen}
                onChange={(event) => {
                    setSummary(null);
                    photos.handleGallerySelect(event);
                }}
            />
            <p className={styles.help}>
                {t('host.properties.editor.photo.formats', undefined, {
                    maxSize: DEFAULT_ENTITY_MAX_FILE_SIZE_MB
                })}
            </p>
        </>
    );
}

/**
 * The card with the photos of a group.
 *
 * @param props - See {@link UnitGroupPhotosProps}.
 */
export function UnitGroupPhotos({
    locale,
    accommodationId,
    family,
    unitNoun,
    groupId,
    idPrefix,
    onBusyChange
}: UnitGroupPhotosProps) {
    const { t } = createTranslations(locale);
    const { noun, gender } = readUnitWords({ unitNoun, t });
    const [attempt, setAttempt] = useState(0);

    return (
        <div
            id={buildFieldId({ prefix: idPrefix, name: 'photo' })}
            className={styles.anchor}
            tabIndex={-1}
        >
            <EditorSection
                locale={locale}
                title={t(`${ROOT}.title`)}
                helpId={sectionHelpId({ vertical: 'accommodation', slug: 'unidades' })}
                subject={{ family, unitNoun }}
            >
                <div className={styles.body}>
                    <p className={styles.help}>
                        {t(`${ROOT}.help.${gender}`, undefined, { noun })}
                    </p>
                    {groupId === null ? (
                        <>
                            <PhotoGrid ariaLabel={t(`${ROOT}.title`)}>
                                <MediaDropzone
                                    variant="tile"
                                    title={t(`${ROOT}.add`)}
                                    disabled
                                    onPick={() => {}}
                                />
                            </PhotoGrid>
                            <p className={styles.help}>{t(`${ROOT}.saveFirst`)}</p>
                        </>
                    ) : (
                        <UnitGroupGallery
                            key={attempt}
                            locale={locale}
                            accommodationId={accommodationId}
                            unitNoun={unitNoun}
                            groupId={groupId}
                            onBusyChange={onBusyChange}
                            onRetry={() => setAttempt((count) => count + 1)}
                        />
                    )}
                </div>
            </EditorSection>
        </div>
    );
}
