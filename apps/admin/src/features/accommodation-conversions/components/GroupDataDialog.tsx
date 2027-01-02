import {
    buildUnitGroupCreateRequest,
    type ConversionPlanGroup,
    findUnclearFormNumbers,
    isSameUnitGroupForm,
    pesosToMinor,
    toUnitGroupFormValues,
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
import { UnitGroupFormFields } from '@/features/accommodations/components/units/UnitGroupFormFields';
import { describeFormIssues, UNIT_FORM_LOCALE } from '@/features/accommodations/utils/unit-errors';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';

const FORM = 'accommodation-units.editor.form';
const ROOT = 'admin-pages.accommodationConversions.groupData';

/** Props of {@link GroupDataDialog}. */
export interface GroupDataDialogProps {
    readonly group: ConversionPlanGroup;
    readonly isHotel: boolean;
    readonly unitNoun: UnitNoun;
    readonly onClose: () => void;
    readonly onSave: (group: ConversionPlanGroup) => void;
}

/**
 * The data of a group of the plan. It reads what was typed with the same rules as the form of a
 * group that exists, and changes only the plan being edited.
 */
export function GroupDataDialog({
    group,
    isHotel,
    unitNoun,
    onClose,
    onSave
}: GroupDataDialogProps) {
    const { t } = useTranslations();
    const locale = UNIT_FORM_LOCALE;
    const [saved] = useState(() =>
        toUnitGroupFormValues({
            group: {
                ...group,
                description: null,
                amenityIds: [],
                price: group.priceMinor === null ? null : group.priceMinor / 100
            },
            locale
        })
    );
    const [typedFor, setTypedFor] = useState({ price: group.saleMode, capacity: group.saleMode });
    const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

    function save(values: UnitGroupFormValues): void {
        const request = buildUnitGroupCreateRequest({ values, currency: group.currency, locale });
        if (!request.ok) {
            const found = describeFormIssues({ issues: request.issues, t });
            for (const field of findUnclearFormNumbers({ values, locale })) {
                if (!found[field]) continue;
                found[field] = t(
                    `${FORM}.${field === 'price' ? 'priceUnclear' : 'integerUnclear'}`
                );
            }
            if (isHotel && values.saleMode === 'BED' && found.capacity) {
                found.capacity = t(`${FORM}.bedCapacityError`);
            }
            setErrors(found);
            return;
        }
        const { name, saleMode, bathroomKind, price, capacity, bedrooms, bathrooms, beds, areaM2 } =
            request.body;
        onSave({
            ...group,
            name,
            saleMode,
            bathroomKind,
            priceMinor: price == null ? null : pesosToMinor(price),
            capacity: capacity ?? null,
            bedrooms: bedrooms ?? null,
            bathrooms: bathrooms ?? null,
            beds,
            areaM2: areaM2 ?? null
        });
        onClose();
    }

    const form = useForm({ defaultValues: saved, onSubmit: ({ value }) => save(value) });

    function change(changes: Partial<UnitGroupFormValues>): void {
        const { saleMode } = form.state.values;
        for (const [field, value] of Object.entries(changes)) {
            form.setFieldValue(field as keyof UnitGroupFormValues, value as never);
        }
        if (changes.price !== undefined) setTypedFor((now) => ({ ...now, price: saleMode }));
        if (changes.capacity !== undefined) setTypedFor((now) => ({ ...now, capacity: saleMode }));
        setErrors((now) =>
            Object.fromEntries(
                Object.entries(now).filter(
                    ([field]) => !((field.split('.')[0] ?? field) in changes)
                )
            )
        );
    }

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => !isSameUnitGroupForm({ values: form.state.values, saved }),
        onOpenChange: (open) => {
            if (!open) onClose();
        }
    });

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{t(`${ROOT}.title`, { name: group.name })}</DialogTitle>
                    <DialogDescription>{t(`${ROOT}.description`)}</DialogDescription>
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
                                fieldErrors={errors}
                                typedFor={typedFor}
                                currency={group.currency}
                                isHotel={isHotel}
                                unitNoun={unitNoun}
                                isNew={false}
                                hasDescription={false}
                                onChange={change}
                            />
                        )}
                    </form.Subscribe>
                    {Object.keys(errors).length > 0 ? (
                        <p
                            role="alert"
                            className="text-destructive text-sm"
                        >
                            {t('admin-pages.accommodations.units.errors.fields')}
                        </p>
                    ) : null}
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                        >
                            {t(`${ROOT}.cancel`)}
                        </Button>
                        <Button type="submit">{t(`${ROOT}.confirm`)}</Button>
                    </DialogFooter>
                </form>
                {confirmDialog}
            </DialogContent>
        </Dialog>
    );
}
