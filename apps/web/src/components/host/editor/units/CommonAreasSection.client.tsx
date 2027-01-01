/**
 * @file CommonAreasSection.client.tsx
 * @description The common areas of a complex or hotel, for their owner (HOS-55): the list, and
 * the dialogs to add, edit and delete them. Every change is saved at once.
 */

import { ImageIcon } from '@repo/icons';
import { getMediaUrl } from '@repo/media';
import {
    type AccommodationFamily,
    MAX_COMMON_AREAS_PER_LISTING,
    type UnitNoun
} from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { ConfirmDialog } from '@/components/account/ui/ConfirmDialog';
import { DataList } from '@/components/account/ui/DataList';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { ListRow } from '@/components/account/ui/ListRow';
import { StatusPill } from '@/components/account/ui/StatusPill';
import { commonAreasApi } from '@/lib/api/common-area-endpoints';
import { type AccommodationMediaRow, accommodationMediaApi } from '@/lib/api/endpoints-protected';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { CommonAreaDialog } from './CommonAreaDialog.client';
import styles from './CommonAreas.module.css';
import { deleteCommonArea, type ListedCommonArea } from './common-area-save';

const ROOT = 'accommodation-units.editor.areas';

/** Props of {@link CommonAreasSection}. */
export interface CommonAreasSectionProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
    /** What the server read. `null` when the read failed. */
    readonly initialAreas: readonly ListedCommonArea[] | null;
    /** The general gallery. `null` when the read failed. */
    readonly initialPhotos: readonly AccommodationMediaRow[] | null;
}

/** The dialog on the screen. `key` makes each opening start clean. */
type Open =
    | { readonly kind: 'form'; readonly area: ListedCommonArea | null; readonly key: number }
    | { readonly kind: 'delete'; readonly area: ListedCommonArea };

/**
 * The list of common areas.
 *
 * @param props - See {@link CommonAreasSectionProps}.
 */
export function CommonAreasSection({
    locale,
    accommodationId,
    family,
    unitNoun,
    initialAreas,
    initialPhotos
}: CommonAreasSectionProps) {
    const { t } = createTranslations(locale);
    const [areas, setAreas] = useState(initialAreas);
    const [photos, setPhotos] = useState(initialPhotos);
    const [open, setOpen] = useState<Open | null>(null);
    /** A deletion nobody answered. */
    const [doubt, setDoubt] = useState(false);
    const openings = useRef(0);
    const addRef = useRef<HTMLButtonElement>(null);
    /** The deleted row takes its button with it: the focus goes to the add button. */
    const [focusAdd, setFocusAdd] = useState(false);

    useEffect(() => {
        if (!focusAdd || open) return;
        // After the dialog restores the focus on its own.
        const frame = requestAnimationFrame(() => {
            addRef.current?.focus();
            setFocusAdd(false);
        });
        return () => cancelAnimationFrame(frame);
    }, [focusAdd, open]);

    async function reloadAreas(): Promise<void> {
        const result = await commonAreasApi.list({ accommodationId });
        // An old list would say that a saved change was not made.
        setAreas(result.ok ? result.data.commonAreas : null);
        if (result.ok) setDoubt(false);
    }

    async function reloadPhotos(): Promise<void> {
        const result = await accommodationMediaApi.listMedia({ id: accommodationId });
        if (result.ok) setPhotos(result.data.media);
    }

    const reload = (): Promise<unknown> => Promise.all([reloadAreas(), reloadPhotos()]);

    function openForm(area: ListedCommonArea | null): void {
        openings.current += 1;
        setOpen({ kind: 'form', area, key: openings.current });
    }

    /** Closing after a failed save: part of it may be saved. */
    function close(): void {
        setOpen(null);
        void reload();
    }

    async function remove(area: ListedCommonArea): Promise<void> {
        const result = await deleteCommonArea({ accommodationId, areaId: area.id });
        if (result.kind === 'deleted') {
            addToast({ type: 'success', message: t(`${ROOT}.deleted`) });
        } else if (result.kind === 'refused') {
            const fallback = t(`${ROOT}.delete.error`);
            const message = translateApiError({ error: result.error, locale, fallback });
            addToast({ type: 'error', message });
        }
        await reload();
        setDoubt(result.kind === 'unconfirmed');
        setFocusAdd(result.kind === 'deleted');
        setOpen(null);
    }

    const isFull = (areas?.length ?? 0) >= MAX_COMMON_AREAS_PER_LISTING;
    const title = t(`${ROOT}.title`);

    /** The first approved photo of an area, in the order of the gallery. */
    const coverOf = (area: ListedCommonArea): string | undefined =>
        photos?.find(
            (photo) => photo.moderationState === 'APPROVED' && area.mediaIds.includes(photo.id)
        )?.url;

    return (
        <EditorSection
            locale={locale}
            title={title}
            helpId={sectionHelpId({ vertical: 'accommodation', slug: 'areas-comunes' })}
            subject={{ family, unitNoun }}
            description={t(`${ROOT}.help`)}
            actions={
                areas === null ? undefined : (
                    <Button
                        ref={addRef}
                        size="lg"
                        disabled={isFull}
                        onClick={() => openForm(null)}
                    >
                        {t(`${ROOT}.add`)}
                    </Button>
                )
            }
        >
            <div className={styles.content}>
                {doubt ? (
                    <Alert
                        tone="warning"
                        locale={locale}
                    >
                        {t(`${ROOT}.delete.unconfirmed`)}
                    </Alert>
                ) : null}
                {isFull ? (
                    <p className={styles.help}>
                        {t(`${ROOT}.full`, undefined, { max: MAX_COMMON_AREAS_PER_LISTING })}
                    </p>
                ) : null}
                {areas === null ? (
                    <ErrorState
                        locale={locale}
                        onRetry={reloadAreas}
                    />
                ) : areas.length === 0 ? (
                    <EmptyState
                        variant="compact"
                        title={t(`${ROOT}.empty`)}
                        description={t(`${ROOT}.emptyHint`)}
                    />
                ) : (
                    <DataList label={title}>
                        {areas.map((area) => {
                            const cover = coverOf(area);
                            return (
                                <ListRow
                                    key={area.id}
                                    rowId={area.id}
                                    title={area.name}
                                    meta={t(`${ROOT}.kinds.${area.kind}`)}
                                    description={area.schedule ?? undefined}
                                    leading={
                                        cover ? (
                                            <img
                                                className={styles.cover}
                                                src={getMediaUrl(cover, { preset: 'thumbnail' })}
                                                alt=""
                                                width={72}
                                                height={72}
                                                loading="lazy"
                                            />
                                        ) : (
                                            <span className={styles.cover}>
                                                <ImageIcon
                                                    size="md"
                                                    aria-hidden="true"
                                                />
                                            </span>
                                        )
                                    }
                                    extra={
                                        <StatusPill tone={area.isPaidExtra ? 'warning' : 'success'}>
                                            {t(
                                                `${ROOT}.${area.isPaidExtra ? 'paidExtra' : 'included'}`
                                            )}
                                        </StatusPill>
                                    }
                                    actions={[
                                        <Button
                                            key="edit"
                                            variant="secondary"
                                            aria-label={t(`${ROOT}.editNamed`, undefined, {
                                                name: area.name
                                            })}
                                            onClick={() => openForm(area)}
                                        >
                                            {t(`${ROOT}.edit`)}
                                        </Button>,
                                        <Button
                                            key="delete"
                                            variant="quiet"
                                            aria-label={t(`${ROOT}.deleteNamed`, undefined, {
                                                name: area.name
                                            })}
                                            onClick={() => setOpen({ kind: 'delete', area })}
                                        >
                                            {t(`${ROOT}.delete.action`)}
                                        </Button>
                                    ]}
                                />
                            );
                        })}
                    </DataList>
                )}
            </div>
            {open?.kind === 'form' ? (
                <CommonAreaDialog
                    key={open.key}
                    open
                    onOpenChange={(next) => {
                        if (!next) close();
                    }}
                    title={t(`${ROOT}.form.${open.area ? 'editTitle' : 'createTitle'}`)}
                    locale={locale}
                    accommodationId={accommodationId}
                    area={open.area}
                    areas={areas ?? []}
                    photos={photos}
                    onPhotoAdded={(media) => setPhotos((now) => [...(now ?? []), media])}
                    onReloadPhotos={() => void reloadPhotos()}
                    onSaved={() => {
                        addToast({ type: 'success', message: t(`${ROOT}.saved`) });
                        close();
                    }}
                />
            ) : null}
            {open?.kind === 'delete' ? (
                <ConfirmDialog
                    open
                    locale={locale}
                    title={t(`${ROOT}.delete.title`, undefined, { name: open.area.name })}
                    description={t(
                        `${ROOT}.delete.${open.area.mediaIds.length > 0 ? 'descriptionPhotos' : 'description'}`
                    )}
                    confirmLabel={t(`${ROOT}.delete.confirm`)}
                    onConfirm={() => remove(open.area)}
                    onCancel={() => setOpen(null)}
                />
            ) : null}
        </EditorSection>
    );
}
