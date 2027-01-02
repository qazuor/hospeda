import { AlertTriangleIcon } from '@repo/icons';
import type {
    CommercialProposalCycle,
    CommercialProposalOptions,
    CommercialProposalPaymentMethod
} from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import {
    MAX_AGREEMENT_AMOUNT_MINOR,
    parseAgreementAmount
} from '@/features/billing-agreements/lib/agreement-amount';
import { getProposalFormWarnings } from '@/features/billing-proposals/lib/proposal-form';
import { formatProposalTotal } from '@/features/billing-proposals/lib/proposal-format';
import { useTranslations } from '@/hooks/use-translations';
import type { ProposalFormSectionProps } from './ProposalRecipientSection';

/** Props for the controlled total-price section. */
export interface ProposalPriceSectionProps extends ProposalFormSectionProps {
    readonly options: CommercialProposalOptions;
}

/** Total amount, cycle and payment method, without price suggestions. */
export function ProposalPriceSection({
    form,
    options,
    onChange,
    errors
}: ProposalPriceSectionProps) {
    const { t } = useTranslations();
    const parsedAmount = parseAgreementAmount({ text: form.amount });
    const amountError =
        Boolean(errors?.amountMinor || errors?.amount) ||
        ((form.amountTouched || form.amount !== '') && parsedAmount === null);
    const hasCardWarning = getProposalFormWarnings({ form, options }).includes(
        'CARD_AMOUNT_OUT_OF_BOUNDS'
    );
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-commercial-proposals.builder.price.title')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                    <Label htmlFor="proposal-amount">
                        {t('admin-commercial-proposals.builder.price.amount')}
                    </Label>
                    <Input
                        id="proposal-amount"
                        data-error-path="amountMinor"
                        inputMode="numeric"
                        value={form.amount}
                        aria-invalid={amountError}
                        aria-describedby={amountError ? 'proposal-amount-error' : undefined}
                        onChange={(event) =>
                            onChange({ ...form, amount: event.target.value, amountTouched: true })
                        }
                        onBlur={() => onChange({ ...form, amountTouched: true })}
                    />
                    {amountError ? (
                        <p
                            id="proposal-amount-error"
                            className="text-destructive text-sm"
                        >
                            {t('admin-commercial-proposals.builder.validation.amount', {
                                max: formatProposalTotal({
                                    amountMinor: MAX_AGREEMENT_AMOUNT_MINOR
                                })
                            })}
                        </p>
                    ) : null}
                </div>
                <div className="space-y-2">
                    <Label>{t('admin-commercial-proposals.builder.price.cycle')}</Label>
                    <Select
                        value={form.cycle}
                        onValueChange={(cycle: CommercialProposalCycle) =>
                            onChange({ ...form, cycle })
                        }
                    >
                        <SelectTrigger
                            aria-label={t('admin-commercial-proposals.builder.price.cycle')}
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="monthly">
                                {t('admin-commercial-proposals.cycle.monthly')}
                            </SelectItem>
                            <SelectItem value="annual">
                                {t('admin-commercial-proposals.cycle.annual')}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>{t('admin-commercial-proposals.builder.price.paymentMethod')}</Label>
                    <Select
                        value={form.paymentMethod}
                        onValueChange={(paymentMethod: CommercialProposalPaymentMethod) =>
                            onChange({ ...form, paymentMethod })
                        }
                    >
                        <SelectTrigger
                            aria-label={t('admin-commercial-proposals.builder.price.paymentMethod')}
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="CARD">
                                {t('admin-commercial-proposals.paymentMethod.CARD')}
                            </SelectItem>
                            <SelectItem value="MANUAL">
                                {t('admin-commercial-proposals.paymentMethod.MANUAL')}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                {hasCardWarning ? (
                    <p
                        role="status"
                        className="flex gap-2 text-amber-700 text-sm md:col-span-3 dark:text-amber-300"
                    >
                        <AlertTriangleIcon aria-hidden="true" />
                        {t('admin-commercial-proposals.builder.price.cardBoundsWarning')}
                    </p>
                ) : null}
            </CardContent>
        </Card>
    );
}
