/**
 * @file StuckRefundPicker.tsx
 * Selector of a stuck refund (HOS-2560), used by «Retry with MP» and the remainder settlement in
 * place of pasting the refund id.
 */

import type { TranslationKey } from '@repo/i18n';
import type { StuckRefund } from '@repo/schemas';
import { type Ref, useId } from 'react';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { stuckRefundOptionLabel } from '../stuck-refund-format';

/** What a form needs to pick its refund from the stuck-refund list. */
export type StuckRefundPickerProps = {
    /** The stuck refunds on the list's current page. */
    readonly refunds: readonly StuckRefund[];
    /** Whether that page is there: a list that is loading or failed is not an empty one. */
    readonly status: 'loading' | 'error' | 'ready';
    /** The selected refund id; empty when none is selected. */
    readonly value: string;
    readonly onChange: (refundId: string) => void;
    /** Lets the list focus this selector when a row's action picks its refund. */
    readonly selectRef?: Ref<HTMLSelectElement>;
};

/** Why there is nothing to pick. */
const EMPTY_PICKER_KEYS = {
    loading: 'admin-billing.proposedRefunds.stuck.loading',
    error: 'admin-billing.proposedRefunds.picker.loadFailed',
    ready: 'admin-billing.proposedRefunds.picker.empty'
} as const satisfies Record<StuckRefundPickerProps['status'], TranslationKey>;

/** Renders the native selector of stuck refunds. */
export function StuckRefundPicker({
    refunds,
    status,
    value,
    onChange,
    selectRef
}: StuckRefundPickerProps) {
    const { t, locale } = useTranslations();
    const id = useId();
    return (
        <div className="space-y-1 sm:col-span-2">
            <Label htmlFor={id}>{t('admin-billing.proposedRefunds.picker.label')}</Label>
            <select
                id={id}
                ref={selectRef}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={value}
                onChange={(event) => onChange(event.target.value)}
            >
                <option value="">{t('admin-billing.proposedRefunds.picker.placeholder')}</option>
                {refunds.map((refund) => (
                    <option
                        key={refund.refundId}
                        value={refund.refundId}
                    >
                        {stuckRefundOptionLabel({ refund, locale, t })}
                    </option>
                ))}
            </select>
            {status === 'ready' && refunds.length > 0 ? null : (
                <p className="text-muted-foreground text-sm">{t(EMPTY_PICKER_KEYS[status])}</p>
            )}
        </div>
    );
}
