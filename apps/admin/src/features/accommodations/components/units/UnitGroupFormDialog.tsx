import {
    type AccommodationFamily,
    buildUnitGroupCreateRequest,
    buildUnitGroupUpdateRequest,
    findUnclearFormNumbers,
    isSameUnitGroupForm,
    NEW_UNIT_GROUP_VALUES,
    type OwnerUnitGroup,
    toUnitGroupFormValues,
    type UnitGroupFormIssue,
    type UnitGroupFormValues,
    type UnitNoun
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useUpdateUnitGroup } from '../../hooks/useAccommodationUnits';
import { useCreateUnitGroup } from '../../hooks/useUnitAdditions';
import {
    describeFormIssues,
    describeUnitError,
    UNIT_FORM_LOCALE,
    type UnitFailure
} from '../../utils/unit-errors';
import { UnitGroupFormFields } from './UnitGroupFormFields';

const FORM = 'accommodation-units.editor.form';
const PANEL = 'admin-pages.accommodations.units.form';

/** Props of {@link UnitGroupFormDialog}. */
export interface UnitGroupFormDialogProps {
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
    readonly currency: OwnerUnitGroup['currency'];
    readonly reason: string;
    /**
     * The group as it was when the form was opened, or `null` for a new one. It must not follow the
     * list: its version is what tells the API that somebody else saved in the meantime.
     */
    readonly group: OwnerUnitGroup | null;
    /** The groups of the listing: tells a new one apart if the answer of its creation gets lost. */
    readonly groupIds: readonly string[];
    readonly onOpenChange: (open: boolean) => void;
    readonly onSaved: () => void;
    /** Opens the form again over the last version. */
    readonly onReload: () => void;
}

/**
 * Creates or edits a unit group for the team (HOS-55). It reads what was typed with the same rules
 * as the form of the owner, so a number nobody can read is refused and never guessed.
 */
export function UnitGroupFormDialog({
    accommodationId,
    family,
    unitNoun,
    currency,
    reason,
    group,
    groupIds,
    onOpenChange,
    onSaved,
    onReload
}: UnitGroupFormDialogProps) {
    const { t } = useTranslations();
    const locale = UNIT_FORM_LOCALE;
    const [knownGroupIds] = useState(groupIds);
    const createGroup = useCreateUnitGroup({ accommodationId, reason, knownGroupIds });
    const updateGroup = useUpdateUnitGroup({ accommodationId, reason });
    const [saved] = useState<UnitGroupFormValues>(() =>
        group ? toUnitGroupFormValues({ group, locale }) : NEW_UNIT_GROUP_VALUES
    );
    const [typedFor, setTypedFor] = useState({ price: saved.saleMode, capacity: saved.saleMode });
    const [failure, setFailure] = useState<UnitFailure | null>(null);
    const isHotel = family === 'HOTEL';

    function refuseInvalid(
        values: UnitGroupFormValues,
        issues: readonly UnitGroupFormIssue[]
    ): void {
        const fieldErrors = describeFormIssues({ issues, t });
        // By the bed that number counts beds, not people.
        if (isHotel && values.saleMode === 'BED' && fieldErrors.capacity) {
            fieldErrors.capacity = t(`${FORM}.bedCapacityError`);
        }
        for (const field of findUnclearFormNumbers({ values, locale })) {
            if (!fieldErrors[field]) continue;
            fieldErrors[field] = t(
                `${FORM}.${field === 'price' ? 'priceUnclear' : 'integerUnclear'}`
            );
        }
        setFailure({
            message: t('admin-pages.accommodations.units.errors.fields'),
            fieldErrors,
            isStale: false
        });
    }

    async function save(values: UnitGroupFormValues): Promise<void> {
        setFailure(null);
        try {
            if (group) {
                const request = buildUnitGroupUpdateRequest({ values, group, locale });
                if (!request.ok) return refuseInvalid(values, request.issues);
                const { version: _version, ...changes } = request.body;
                // Only spaces were typed, for example: there is nothing to send.
                if (Object.keys(changes).length > 0) {
                    await updateGroup.mutateAsync({ groupId: group.id, changes: request.body });
                }
            } else {
                const request = buildUnitGroupCreateRequest({ values, currency, locale });
                if (!request.ok) return refuseInvalid(values, request.issues);
                await createGroup.mutateAsync(request.body);
            }
            onSaved();
            onOpenChange(false);
        } catch (error) {
            setFailure(describeUnitError({ error, t }));
        }
    }

    const form = useForm({
        defaultValues: saved,
        onSubmit: async ({ value }) => save(value)
    });

    function change(changes: Partial<UnitGroupFormValues>): void {
        const { saleMode } = form.state.values;
        for (const [field, value] of Object.entries(changes)) {
            form.setFieldValue(field as keyof UnitGroupFormValues, value as never);
        }
        if (changes.price !== undefined) setTypedFor((now) => ({ ...now, price: saleMode }));
        if (changes.capacity !== undefined) setTypedFor((now) => ({ ...now, capacity: saleMode }));
        const touched = Object.keys(changes);
        // These two decide what another field means.
        if (changes.saleMode) touched.push('capacity');
        if (changes.bathroomKind) touched.push('bathrooms');
        setFailure(
            (now) =>
                now && {
                    ...now,
                    fieldErrors: Object.fromEntries(
                        Object.entries(now.fieldErrors).filter(
                            ([field]) => !touched.includes(field.split('.')[0] ?? field)
                        )
                    )
                }
        );
    }

    const { handleOpenChange: closeUnlessDirty, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => !isSameUnitGroupForm({ values: form.state.values, saved }),
        onOpenChange
    });
    /** What is being saved cannot be taken back: the dialog waits to tell how it ended. */
    const handleOpenChange = (open: boolean): void => {
        if (!form.state.isSubmitting) closeUnlessDirty(open);
    };

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>
                        {t(`${PANEL}.${group ? 'editTitle' : 'createTitle'}`)}
                    </DialogTitle>
                    <DialogDescription>{t(`${PANEL}.description`)}</DialogDescription>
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
                            <UnitGroupFormFields
                                values={values}
                                fieldErrors={failure?.fieldErrors ?? {}}
                                typedFor={typedFor}
                                currency={group?.currency ?? currency}
                                isHotel={isHotel}
                                unitNoun={unitNoun}
                                isNew={group === null}
                                onChange={change}
                            />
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
                                    <p>{t(`${PANEL}.reloadWarning`)}</p>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={onReload}
                                    >
                                        {t(`${PANEL}.reload`)}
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
                                        {t(`${PANEL}.cancel`)}
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSaving || failure?.isStale === true}
                                    >
                                        {t(`${PANEL}.${isSaving ? 'saving' : 'save'}`)}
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
