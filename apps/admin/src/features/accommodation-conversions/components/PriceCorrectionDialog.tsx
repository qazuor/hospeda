import {
    type ConversionPlan,
    ConversionPlanPriceCorrectionSchema,
    type PriceCurrencyEnum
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
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { readPriceMinor, writePriceMinor } from '../utils/plan-money';

const ROOT = 'admin-pages.accommodationConversions.prices.dialog';

/** A corrected price of the plan. */
export type PriceCorrection = ConversionPlan['priceCorrections'][number];

/** Props of {@link PriceCorrectionDialog}. */
export interface PriceCorrectionDialogProps {
    readonly listing: { readonly id: string; readonly name: string };
    /** The one in the plan, to edit it. */
    readonly correction: PriceCorrection | undefined;
    /** The currency every listing needs. */
    readonly currency: PriceCurrencyEnum;
    readonly onClose: () => void;
    readonly onSave: (correction: PriceCorrection) => void;
}

/** Registers the price of a listing in the common currency. It is typed in units of it. */
export function PriceCorrectionDialog({
    listing,
    correction,
    currency,
    onClose,
    onSave
}: PriceCorrectionDialogProps) {
    const { t } = useTranslations();
    const [errors, setErrors] = useState<{ readonly price?: string; readonly reason?: string }>({});
    const [saved] = useState(() => ({
        // An amount in another currency is not a start for this one.
        price: correction?.currency === currency ? writePriceMinor(correction.priceMinor) : '',
        reason: correction?.reason ?? ''
    }));
    const form = useForm({
        defaultValues: saved,
        onSubmit: ({ value }) => {
            const price = readPriceMinor(value.price);
            const parsed = ConversionPlanPriceCorrectionSchema.safeParse({
                listingId: listing.id,
                priceMinor: price.ok ? price.priceMinor : 1,
                currency,
                reason: value.reason
            });
            if (!price.ok || !parsed.success) {
                setErrors({
                    price: price.ok ? undefined : t(`${ROOT}.errors.${price.problem}`),
                    reason: parsed.success ? undefined : t(`${ROOT}.errors.reason`)
                });
                return;
            }
            onSave(parsed.data);
            onClose();
        }
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () =>
            form.state.values.price !== saved.price || form.state.values.reason !== saved.reason,
        onOpenChange: (open) => {
            if (!open) onClose();
        }
    });
    const change = (field: 'price' | 'reason', value: string): void => {
        form.setFieldValue(field, value);
        setErrors((now) => ({ ...now, [field]: undefined }));
    };

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent>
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
                                <FieldRow
                                    id="conversion-price"
                                    label={t(`${ROOT}.price`, { currency })}
                                    hint={t(`${ROOT}.priceHint`)}
                                    error={errors.price}
                                >
                                    {(control) => (
                                        <Input
                                            {...control}
                                            autoComplete="off"
                                            inputMode="decimal"
                                            value={values.price}
                                            onChange={({ target }) => change('price', target.value)}
                                        />
                                    )}
                                </FieldRow>
                                <FieldRow
                                    id="conversion-price-reason"
                                    label={t(`${ROOT}.reason`)}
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
