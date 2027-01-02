/**
 * @file CommonAreaDialog.client.tsx
 * @description The form of a common area of a complex or hotel (HOS-55). What is typed and chosen
 * stays on the screen until the server confirms it.
 */

import {
    COMMON_AREA_KINDS,
    type CommonAreaInput,
    CommonAreaInputSchema,
    type CommonAreaKind
} from '@repo/schemas';
import { type FormEvent, useRef, useState } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { Field } from '@/components/account/ui/Field';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import { Select } from '@/components/account/ui/Select';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import type { AccommodationMediaRow } from '@/lib/api/endpoints-protected';
import { translateApiError } from '@/lib/api-errors';
import { useUnsavedChangesGuard } from '@/lib/forms/use-unsaved-changes-guard';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { CommonAreaPhotos, selectablePhotos } from './CommonAreaPhotos';
import styles from './CommonAreas.module.css';
import {
    type AreaSaveResult,
    type ListedCommonArea,
    saveCommonArea,
    startAreaDraft
} from './common-area-save';
import { useAreaPhotoUpload } from './use-area-photos';

const ROOT = 'accommodation-units.editor.areas';

interface Values {
    readonly kind: CommonAreaKind | '';
    readonly name: string;
    readonly description: string;
    readonly schedule: string;
    readonly isPaidExtra: boolean;
}

const sameValues = (a: Values, b: Values): boolean =>
    (Object.keys(a) as (keyof Values)[]).every((field) => a[field] === b[field]);

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((id) => b.includes(id));

/** Props of {@link CommonAreaDialog}. */
export interface CommonAreaDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The area being edited, or `null` for a new one. */
    readonly area: ListedCommonArea | null;
    /** Every area, to tell where a photo is today. */
    readonly areas: readonly ListedCommonArea[];
    /** The general gallery, `null` when it could not be read. */
    readonly photos: readonly AccommodationMediaRow[] | null;
    /** A photo was added to the gallery. */
    readonly onPhotoAdded: (media: AccommodationMediaRow) => void;
    readonly onReloadPhotos: () => void;
    /** The area and its photos were saved. */
    readonly onSaved: () => void;
}

/**
 * The dialog that creates or edits a common area. Mount one per opening: it remembers what it
 * already wrote.
 *
 * @param props - See {@link CommonAreaDialogProps}.
 */
export function CommonAreaDialog({
    open,
    onOpenChange,
    locale,
    accommodationId,
    area,
    areas,
    photos,
    onPhotoAdded,
    onReloadPhotos,
    onSaved
}: CommonAreaDialogProps) {
    const { t } = createTranslations(locale);
    const [draft] = useState(() => startAreaDraft(area));
    const [initial] = useState<Values>(() => ({
        kind: area?.kind ?? '',
        name: area?.name ?? '',
        description: area?.description ?? '',
        schedule: area?.schedule ?? '',
        isPaidExtra: area?.isPaidExtra ?? false
    }));
    const [values, setValues] = useState(initial);
    const [selected, setSelected] = useState<readonly string[]>(area?.mediaIds ?? []);
    const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
    const [failure, setFailure] = useState<string | null>(null);
    const [isGone, setIsGone] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    // Two submits can come before the page is drawn again.
    const isSent = useRef(false);

    const uploads = useAreaPhotoUpload({
        locale,
        accommodationId,
        onUploaded: ({ media, areaId }) => {
            onPhotoAdded(media);
            setSelected((now) => [...now, media.id]);
            if (areaId !== null) draft.photoIds = [...draft.photoIds, media.id];
        }
    });
    const isBusy = isSaving || uploads.isUploading;
    const isDirty = !sameValues(values, initial) || !sameIds(selected, draft.photoIds);

    useUnsavedChangesGuard({
        isDirty: open && (isBusy || isDirty),
        message: uploads.isUploading ? t(`${ROOT}.leaveUpload`) : t(`${ROOT}.leaveUnsaved`),
        title: t('common.confirmations.unsavedChanges.title'),
        confirmLabel: t('common.confirmations.unsavedChanges.confirm'),
        cancelLabel: t('common.confirmations.unsavedChanges.cancel'),
        guardsSaves: false,
        locale
    });

    // The fields stay focusable and readable while locked; what they would change is ignored.
    function change(changes: Partial<Values>): void {
        if (isSent.current) return;
        setValues((now) => ({ ...now, ...changes }));
        setFieldErrors((now) =>
            Object.fromEntries(Object.entries(now).filter(([field]) => !(field in changes)))
        );
    }

    function describe(result: Exclude<AreaSaveResult, { ok: true }>): string {
        if (result.kind === 'refused' && result.error) {
            const fallback = t(`${ROOT}.errors.notSaved`);
            return translateApiError({ error: result.error, locale, fallback });
        }
        return t(`${ROOT}.errors.${result.kind === 'refused' ? 'notSaved' : result.kind}`);
    }

    async function submit(event: FormEvent): Promise<void> {
        event.preventDefault();
        event.stopPropagation();
        if (isSent.current || uploads.isUploading || isGone) return;
        const parsed = CommonAreaInputSchema.safeParse(values);
        if (!parsed.success) {
            setFieldErrors(
                Object.fromEntries(
                    parsed.error.issues.map((issue) => {
                        const field = String(issue.path[0]);
                        return [field, t(`${ROOT}.form.errors.${field}`)];
                    })
                )
            );
            return;
        }
        isSent.current = true;
        setIsSaving(true);
        setFailure(null);
        // A photo that left the gallery cannot be put in the area or taken off it.
        const inGallery = photos && new Set(selectablePhotos(photos).map(({ id }) => id));
        const keep = (ids: readonly string[]) =>
            inGallery ? ids.filter((id) => inGallery.has(id)) : ids;
        draft.photoIds = keep(draft.photoIds);
        const result = await saveCommonArea({
            accommodationId,
            draft,
            values: parsed.data as CommonAreaInput,
            photoIds: keep(selected)
        });
        isSent.current = false;
        setIsSaving(false);
        if (result.ok) {
            onSaved();
            return;
        }
        setFailure(describe(result));
        setIsGone(result.kind === 'gone');
        if (result.kind === 'photos' || result.kind === 'photosUnconfirmed') onReloadPhotos();
    }

    const otherAreaByPhoto = new Map(
        areas
            .filter(({ id }) => id !== draft.areaId)
            .flatMap(({ name, mediaIds }) => mediaIds.map((id) => [id, name] as const))
    );
    const formId = 'common-area-form';
    const locked = isSaving || undefined;
    // A new area that was saved without its photos is being edited from then on.
    const title = t(`${ROOT}.form.${draft.areaId === null ? 'createTitle' : 'editTitle'}`);

    return (
        <Dialog
            open={open}
            // Closing now would hide how the write or the upload ends.
            onOpenChange={(next) => {
                if (!isBusy) onOpenChange(next);
            }}
            // A slip must not throw away what was typed; the buttons still close.
            dismissible={!isBusy && !isDirty}
            title={title}
            locale={locale}
            footer={
                <>
                    <Button
                        variant="secondary"
                        aria-disabled={isBusy || undefined}
                        onClick={() => {
                            if (!isBusy) onOpenChange(false);
                        }}
                    >
                        {t(`${ROOT}.form.cancel`)}
                    </Button>
                    <Button
                        type="submit"
                        form={formId}
                        loading={isSaving}
                        disabled={uploads.isUploading || isGone}
                    >
                        {t(`${ROOT}.form.save`)}
                    </Button>
                </>
            }
        >
            <form
                id={formId}
                noValidate
                className={styles.form}
                onSubmit={(event) => void submit(event)}
            >
                <Field
                    locale={locale}
                    label={t(`${ROOT}.form.kind`)}
                    error={fieldErrors.kind}
                    required
                >
                    <Select
                        aria-disabled={locked}
                        value={values.kind}
                        onChange={(event) => change({ kind: event.target.value as CommonAreaKind })}
                    >
                        {values.kind === '' ? (
                            <option value="">{t(`${ROOT}.form.chooseKind`)}</option>
                        ) : null}
                        {COMMON_AREA_KINDS.map((kind) => (
                            <option
                                key={kind}
                                value={kind}
                            >
                                {t(`${ROOT}.kinds.${kind}`)}
                            </option>
                        ))}
                    </Select>
                </Field>
                <Field
                    locale={locale}
                    label={t(`${ROOT}.form.name`)}
                    error={fieldErrors.name}
                    required
                >
                    <TextInput
                        readOnly={isSaving}
                        autoComplete="off"
                        value={values.name}
                        onChange={(event) => change({ name: event.target.value })}
                    />
                </Field>
                <Field
                    locale={locale}
                    label={t(`${ROOT}.form.description`)}
                    error={fieldErrors.description}
                    optional
                >
                    <Textarea
                        readOnly={isSaving}
                        rows={3}
                        value={values.description}
                        onChange={(event) => change({ description: event.target.value })}
                    />
                </Field>
                <Field
                    locale={locale}
                    label={t(`${ROOT}.form.schedule`)}
                    hint={t(`${ROOT}.form.scheduleHint`)}
                    error={fieldErrors.schedule}
                    optional
                >
                    <TextInput
                        readOnly={isSaving}
                        autoComplete="off"
                        value={values.schedule}
                        onChange={(event) => change({ schedule: event.target.value })}
                    />
                </Field>
                <RadioGroup
                    locale={locale}
                    legend={t(`${ROOT}.form.cost`)}
                    value={values.isPaidExtra ? 'paid' : 'included'}
                    onValueChange={(value) => change({ isPaidExtra: value === 'paid' })}
                >
                    <Radio
                        value="included"
                        aria-disabled={locked}
                        label={t(`${ROOT}.included`)}
                    />
                    <Radio
                        value="paid"
                        aria-disabled={locked}
                        label={t(`${ROOT}.paidExtra`)}
                    />
                </RadioGroup>
                <CommonAreaPhotos
                    locale={locale}
                    photos={photos}
                    selected={selected}
                    otherAreaByPhoto={otherAreaByPhoto}
                    isUploading={uploads.isUploading}
                    isDisabled={isSaving || isGone}
                    errors={uploads.errors}
                    onToggle={(id) => {
                        if (isSent.current) return;
                        setSelected((now) =>
                            now.includes(id) ? now.filter((other) => other !== id) : [...now, id]
                        );
                    }}
                    onFiles={(files) => void uploads.upload({ files, areaId: draft.areaId })}
                    onRetry={onReloadPhotos}
                />
                {failure ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {failure}
                    </Alert>
                ) : null}
            </form>
        </Dialog>
    );
}
