import { ConversionPlanVerifiedAddressSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { loadAllDestinations } from '@/components/entity-form/fields/entity-selects/utils/destination-api.utils';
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
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import type { ConversionListingData } from '../hooks/useConversionListings';
import type { VerifiedAddress } from '../utils/plan-address';
import { SELECT_CLASS } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions.addresses.dialog';
const FIELDS = ['street', 'number', 'destinationId', 'reason'] as const;
type Field = (typeof FIELDS)[number];

/** Props of {@link VerifiedAddressDialog}. */
export interface VerifiedAddressDialogProps {
    readonly listing: ConversionListingData;
    /** The one in the plan, to edit it. */
    readonly verified: VerifiedAddress | undefined;
    readonly onClose: () => void;
    readonly onSave: (address: VerifiedAddress) => void;
}

/**
 * Registers the real address of a listing whose own is wrong. It goes in the plan: the listing is
 * not modified, and the owner sees the address and the reason before accepting.
 */
export function VerifiedAddressDialog({
    listing,
    verified,
    onClose,
    onSave
}: VerifiedAddressDialogProps) {
    const { t } = useTranslations();
    const [errors, setErrors] = useState<Readonly<Partial<Record<Field, string>>>>({});
    const [saved] = useState<Record<Field, string>>(() => ({
        street: verified?.street ?? listing.address.street ?? '',
        number: verified?.number ?? listing.address.number ?? '',
        destinationId: verified?.destinationId ?? listing.address.destinationId ?? '',
        reason: verified?.reason ?? ''
    }));
    const cities = useQuery({
        queryKey: ['destinations', 'conversion-address'],
        queryFn: async () => {
            const all = await loadAllDestinations();
            // It answers an empty list when it fails.
            if (all.length === 0) throw new Error('No destinations');
            return all;
        },
        staleTime: 5 * 60 * 1000
    });
    // The city of the listing can be read even if the others cannot.
    const ownCity = {
        value: listing.address.destinationId ?? '',
        label: listing.address.city ?? ''
    };
    const loaded = cities.data ?? [];
    const isOwnMissing =
        ownCity.value && ownCity.label && !loaded.some(({ value }) => value === ownCity.value);
    const options = isOwnMissing ? [ownCity, ...loaded] : loaded;

    const form = useForm({
        defaultValues: saved,
        onSubmit: ({ value }) => {
            const parsed = ConversionPlanVerifiedAddressSchema.safeParse({
                ...value,
                listingId: listing.id
            });
            if (!parsed.success) {
                const wrong = new Set(parsed.error.issues.map(({ path }) => path[0]));
                setErrors(
                    Object.fromEntries(
                        FIELDS.filter((field) => wrong.has(field)).map((field) => [
                            field,
                            t(`${ROOT}.errors.${field}`)
                        ])
                    )
                );
                return;
            }
            onSave(parsed.data);
            onClose();
        }
    });
    const change = (field: Field, value: string): void => {
        form.setFieldValue(field, value);
        setErrors((now) => ({ ...now, [field]: undefined }));
    };
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => FIELDS.some((field) => form.state.values[field] !== saved[field]),
        onOpenChange: (open) => {
            if (!open) onClose();
        }
    });

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{t(`${ROOT}.title`, { name: listing.name })}</DialogTitle>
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
                            <>
                                {(['street', 'number'] as const).map((field) => (
                                    <FieldRow
                                        key={field}
                                        id={`conversion-address-${field}`}
                                        label={t(`${ROOT}.${field}`)}
                                        error={errors[field]}
                                    >
                                        {(control) => (
                                            <Input
                                                {...control}
                                                autoComplete="off"
                                                maxLength={field === 'street' ? 50 : 10}
                                                value={values[field]}
                                                onChange={({ target }) =>
                                                    change(field, target.value)
                                                }
                                            />
                                        )}
                                    </FieldRow>
                                ))}
                                <FieldRow
                                    id="conversion-address-destinationId"
                                    label={t(`${ROOT}.destinationId`)}
                                    hint={cities.isError ? t(`${ROOT}.citiesError`) : undefined}
                                    error={errors.destinationId}
                                >
                                    {(control) => (
                                        <select
                                            {...control}
                                            className={SELECT_CLASS}
                                            value={values.destinationId}
                                            onChange={({ target }) =>
                                                change('destinationId', target.value)
                                            }
                                        >
                                            <option value="">{t(`${ROOT}.chooseCity`)}</option>
                                            {options.map(({ value, label }) => (
                                                <option
                                                    key={value}
                                                    value={value}
                                                >
                                                    {label}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </FieldRow>
                                <FieldRow
                                    id="conversion-address-reason"
                                    label={t(`${ROOT}.reason`)}
                                    hint={t(`${ROOT}.reasonHint`)}
                                    error={errors.reason}
                                >
                                    {(control) => (
                                        <Textarea
                                            {...control}
                                            required
                                            rows={3}
                                            maxLength={500}
                                            value={values.reason}
                                            onChange={({ target }) =>
                                                change('reason', target.value)
                                            }
                                        />
                                    )}
                                </FieldRow>
                            </>
                        )}
                    </form.Subscribe>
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
