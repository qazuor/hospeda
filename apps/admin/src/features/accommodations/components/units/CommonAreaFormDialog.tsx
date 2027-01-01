import {
    COMMON_AREA_KINDS,
    type CommonAreaInput,
    CommonAreaInputSchema,
    type CommonAreaKind,
    type CommonAreaPatch
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { hasFormChanges } from '@/lib/form-changes';
import {
    type ListedCommonArea,
    useChangeCommonArea
} from '../../hooks/useAccommodationCommonAreas';
import { type CommonAreaFailure, describeCommonAreaError } from '../../utils/common-area-errors';
import { describeFormIssues } from '../../utils/unit-errors';
import { FieldRow } from './FieldRow';

const PANEL = 'admin-pages.accommodations.commonAreas';
const FORM = `${PANEL}.form` as const;
const SELECT_CLASS = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** The form of an area, as typed. */
interface CommonAreaValues {
    readonly kind: CommonAreaKind | '';
    readonly name: string;
    readonly description: string;
    readonly schedule: string;
    readonly isPaidExtra: boolean;
}

const FIELDS = ['kind', 'name', 'description', 'schedule', 'isPaidExtra'] as const;

/** Props of {@link CommonAreaFormDialog}. */
export interface CommonAreaFormDialogProps {
    readonly accommodationId: string;
    readonly reason: string;
    /** The area as it was when the form was opened, or `null` for a new one. */
    readonly area: ListedCommonArea | null;
    /** The areas of the listing: tells a new one apart if the answer of its creation gets lost. */
    readonly areaIds: readonly string[];
    readonly onOpenChange: (open: boolean) => void;
    readonly onSaved: () => void;
    /** Opens the form again over the last version. */
    readonly onReload: () => void;
}

/** Creates or edits a common area of a complex or hotel for the team (HOS-55). */
export function CommonAreaFormDialog({
    accommodationId,
    reason,
    area,
    areaIds,
    onOpenChange,
    onSaved,
    onReload
}: CommonAreaFormDialogProps) {
    const { t } = useTranslations();
    const [shownAreaIds] = useState(areaIds);
    const changeArea = useChangeCommonArea({ accommodationId, reason, shownAreaIds });
    const [failure, setFailure] = useState<CommonAreaFailure | null>(null);
    /** What an attempt already sent. Put back as it was, it has to be sent again. */
    const sentFields = useRef<ReadonlySet<string>>(new Set());
    const [saved] = useState<CommonAreaValues>(() => ({
        kind: area?.kind ?? '',
        name: area?.name ?? '',
        description: area?.description ?? '',
        schedule: area?.schedule ?? '',
        isPaidExtra: area?.isPaidExtra ?? false
    }));

    /** Only what changed: somebody else may have saved the rest. `null` clears a text. */
    function readChanges(data: CommonAreaInput): CommonAreaPatch {
        const entries = FIELDS.filter(
            (field) => (data[field] ?? '') !== saved[field] || sentFields.current.has(field)
        ).map((field) => [field, data[field] === '' ? null : data[field]] as const);
        sentFields.current = new Set([...sentFields.current, ...entries.map(([field]) => field)]);
        return Object.fromEntries(entries);
    }

    const form = useForm({
        defaultValues: saved,
        onSubmit: async ({ value }) => {
            setFailure(null);
            const result = CommonAreaInputSchema.safeParse(value);
            if (!result.success) {
                setFailure({
                    message: t(`${PANEL}.errors.fields`),
                    fieldErrors: describeFormIssues({ issues: result.error.issues, t }),
                    isStale: false,
                    isGone: false
                });
                return;
            }
            try {
                if (area) {
                    const changes = readChanges(result.data);
                    // Only spaces were typed, for example: there is nothing to send.
                    if (Object.keys(changes).length > 0) {
                        await changeArea.mutateAsync({ kind: 'edit', areaId: area.id, changes });
                    }
                } else {
                    await changeArea.mutateAsync({ kind: 'create', data: result.data });
                }
                onSaved();
                onOpenChange(false);
            } catch (error) {
                setFailure(describeCommonAreaError({ error, t }));
            }
        }
    });

    const { handleOpenChange: closeUnlessDirty, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => hasFormChanges({ form }),
        onOpenChange
    });
    /** What is being saved cannot be taken back: the dialog waits to tell how it ended. */
    const handleOpenChange = (open: boolean): void => {
        if (!form.state.isSubmitting) closeUnlessDirty(open);
    };

    function change(changes: Partial<CommonAreaValues>): void {
        for (const [field, value] of Object.entries(changes)) {
            form.setFieldValue(field as keyof CommonAreaValues, value as never);
        }
        setFailure(
            (now) =>
                now && {
                    ...now,
                    fieldErrors: Object.fromEntries(
                        Object.entries(now.fieldErrors).filter(([field]) => !(field in changes))
                    )
                }
        );
    }
    const errors = failure?.fieldErrors ?? {};

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{t(`${FORM}.${area ? 'editTitle' : 'createTitle'}`)}</DialogTitle>
                    <DialogDescription>{t(`${FORM}.description`)}</DialogDescription>
                </DialogHeader>
                <form
                    noValidate
                    className="space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void form.handleSubmit();
                    }}
                >
                    <form.Subscribe selector={(state) => state.values}>
                        {(values) => (
                            <>
                                <FieldRow
                                    id="common-area-kind"
                                    label={t(`${FORM}.kind`)}
                                    error={errors.kind}
                                >
                                    {(control) => (
                                        <select
                                            {...control}
                                            className={SELECT_CLASS}
                                            value={values.kind}
                                            onChange={({ target }) =>
                                                change({ kind: target.value as CommonAreaKind })
                                            }
                                        >
                                            {values.kind === '' ? (
                                                <option value="">{t(`${FORM}.chooseKind`)}</option>
                                            ) : null}
                                            {COMMON_AREA_KINDS.map((kind) => (
                                                <option
                                                    key={kind}
                                                    value={kind}
                                                >
                                                    {t(`${PANEL}.kinds.${kind}`)}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </FieldRow>
                                <FieldRow
                                    id="common-area-name"
                                    label={t(`${FORM}.name`)}
                                    error={errors.name}
                                >
                                    {(control) => (
                                        <Input
                                            {...control}
                                            autoComplete="off"
                                            value={values.name}
                                            onChange={({ target }) =>
                                                change({ name: target.value })
                                            }
                                        />
                                    )}
                                </FieldRow>
                                <FieldRow
                                    id="common-area-description"
                                    label={t(`${FORM}.details`)}
                                    error={errors.description}
                                >
                                    {(control) => (
                                        <Textarea
                                            {...control}
                                            value={values.description}
                                            onChange={({ target }) =>
                                                change({ description: target.value })
                                            }
                                        />
                                    )}
                                </FieldRow>
                                <FieldRow
                                    id="common-area-schedule"
                                    label={t(`${FORM}.schedule`)}
                                    hint={t(`${FORM}.scheduleHint`)}
                                    error={errors.schedule}
                                >
                                    {(control) => (
                                        <Input
                                            {...control}
                                            autoComplete="off"
                                            value={values.schedule}
                                            onChange={({ target }) =>
                                                change({ schedule: target.value })
                                            }
                                        />
                                    )}
                                </FieldRow>
                                <label className="flex items-center gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        checked={values.isPaidExtra}
                                        onChange={({ target }) =>
                                            change({ isPaidExtra: target.checked })
                                        }
                                    />
                                    {t(`${FORM}.isPaidExtra`)}
                                </label>
                            </>
                        )}
                    </form.Subscribe>
                    {failure ? (
                        <div
                            role="alert"
                            className="space-y-2 text-destructive text-sm"
                        >
                            <p>{failure.message}</p>
                            {failure.isStale ? (
                                <>
                                    <p>
                                        {t('admin-pages.accommodations.units.form.reloadWarning')}
                                    </p>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={onReload}
                                    >
                                        {t('admin-pages.accommodations.units.form.reload')}
                                    </Button>
                                </>
                            ) : null}
                        </div>
                    ) : null}
                    <DialogFooter>
                        <form.Subscribe selector={(state) => state.isSubmitting}>
                            {(isSaving) => (
                                <>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={isSaving}
                                        onClick={() => handleOpenChange(false)}
                                    >
                                        {t('admin-pages.accommodations.units.form.cancel')}
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSaving || failure?.isStale || failure?.isGone}
                                    >
                                        {t(
                                            `admin-pages.accommodations.units.form.${isSaving ? 'saving' : 'save'}`
                                        )}
                                    </Button>
                                </>
                            )}
                        </form.Subscribe>
                    </DialogFooter>
                </form>
                {confirmDialog}
            </DialogContent>
        </Dialog>
    );
}
