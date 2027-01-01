/**
 * @file RefundAmountField.tsx
 * The amount field of the forms that record a refund (HOS-4397): text with a comma for the cents,
 * and under it the amount as the panel understood it.
 */

import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits, parseMajorToMinor } from '@/lib/format-helpers';

/** Currency of the typed amount: the label of both forms asks for pesos. */
const TYPED_CURRENCY = 'ARS';

/** Formats an amount of these forms, which are in pesos. */
export const formatTypedRefundAmount = ({ amountMinor }: { readonly amountMinor: number }) =>
    formatMinorUnits({ amountMinor, currency: TYPED_CURRENCY });

/** Props of {@link RefundAmountField}. */
export interface RefundAmountFieldProps {
    readonly label: string;
    /** The typed text; the form reads it with `parseMajorToMinor`. */
    readonly value: string;
    readonly onChange: (value: string) => void;
    /** Lets the surrounding form validate after leaving the amount field. */
    readonly onBlur?: () => void;
}

/** Renders the amount input and the amount it stands for, or how to write it. */
export function RefundAmountField({ label, value, onChange, onBlur }: RefundAmountFieldProps) {
    const { t } = useTranslations();
    const id = useId();
    const amountMinor = parseMajorToMinor({ text: value });
    const invalid = amountMinor === null && value.trim() !== '';
    return (
        <div className="space-y-1">
            <Label htmlFor={id}>{label}</Label>
            <Input
                id={id}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={value}
                aria-invalid={invalid}
                aria-describedby={`${id}-hint`}
                onChange={(event) => onChange(event.target.value)}
                onBlur={onBlur}
            />
            <p
                id={`${id}-hint`}
                aria-live="polite"
                data-testid="refund-amount-hint"
                className={invalid ? 'text-destructive text-sm' : 'text-muted-foreground text-sm'}
            >
                {amountMinor === null
                    ? t('admin-billing.refundAmountField.howToWrite')
                    : t('admin-billing.refundAmountField.understood', {
                          amount: formatTypedRefundAmount({ amountMinor })
                      })}
            </p>
        </div>
    );
}
