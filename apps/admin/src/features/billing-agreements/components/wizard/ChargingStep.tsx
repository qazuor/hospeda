import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementDefaultsValue,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefundAmountField } from '@/features/billing-refunds/components/RefundAmountField';
import { useTranslations } from '@/hooks/use-translations';
import { validateAgreementCharge } from '../../lib/agreement-amount';
import { formatAgreementAmount } from '../../lib/agreement-format';
import {
    type AgreementWizardDraft,
    agreementDraftToRequest
} from '../../lib/agreement-wizard-draft';

/** One payment method and charge for every line of this agreement. */
export function ChargingStep({
    draft,
    defaults,
    instructions,
    previousNotEnded,
    onChange,
    onNext
}: {
    readonly draft: AgreementWizardDraft;
    readonly defaults: AgreementDefaultsValue;
    readonly instructions: string;
    readonly previousNotEnded: boolean;
    readonly onChange: (patch: Partial<AgreementWizardDraft>) => void;
    readonly onNext?: () => void;
}) {
    const { t } = useTranslations();
    const [amountBlurred, setAmountBlurred] = useState(false);
    const form = useForm({
        defaultValues: {
            paymentMethod: draft.paymentMethod,
            amount: draft.amountMinor === null ? '' : String(draft.amountMinor / 100),
            cycle: draft.cycle,
            grace: String(draft.graceDays ?? defaults.defaultGraceDays)
        },
        onSubmit: ({ value }) => {
            const result = validateAgreementCharge({ ...value, defaults, previousNotEnded });
            const parsed = agreementDraftToRequest({
                draft: {
                    ...draft,
                    paymentMethod: value.paymentMethod,
                    cycle: value.cycle,
                    amountMinor: result.amountMinor,
                    graceDays: result.graceDays
                }
            });
            if (result.valid && parsed) {
                onChange(parsed);
                onNext?.();
            }
        }
    });
    return (
        <form
            className="space-y-4"
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            <form.Field name="paymentMethod">
                {(field) => (
                    <fieldset className="space-y-2">
                        <legend>{t('admin-billing.agreements.terms.paymentMethod')}</legend>
                        {(['CARD', 'MANUAL'] as const).map((method) => (
                            <Label
                                key={method}
                                className="flex gap-2"
                            >
                                <input
                                    type="radio"
                                    name="agreement-payment-method"
                                    checked={field.state.value === method}
                                    onChange={() => {
                                        field.handleChange(method);
                                        onChange({
                                            paymentMethod: method,
                                            graceDays:
                                                method === 'MANUAL'
                                                    ? null
                                                    : Number(form.state.values.grace)
                                        });
                                    }}
                                />
                                {t(
                                    method === 'CARD'
                                        ? 'admin-billing.agreements.wizard.card'
                                        : 'admin-billing.agreements.wizard.manual'
                                )}
                            </Label>
                        ))}
                    </fieldset>
                )}
            </form.Field>
            <form.Field name="amount">
                {(field) => (
                    <div>
                        <RefundAmountField
                            onBlur={() => setAmountBlurred(true)}
                            label={t('admin-billing.agreements.wizard.amount')}
                            value={field.state.value}
                            onChange={(amount) => {
                                field.handleChange(amount);
                                const parsed = validateAgreementCharge({
                                    ...form.state.values,
                                    amount,
                                    defaults,
                                    previousNotEnded
                                });
                                onChange({ amountMinor: parsed.amountMinor });
                            }}
                        />
                    </div>
                )}
            </form.Field>
            <form.Field name="cycle">
                {(field) => (
                    <>
                        <Label htmlFor="agreement-cycle">
                            {t('admin-billing.agreements.terms.cycle')}
                        </Label>
                        <select
                            id="agreement-cycle"
                            value={field.state.value}
                            onChange={(event) => {
                                const cycle =
                                    event.target.value === 'annual' ? 'annual' : 'monthly';
                                field.handleChange(cycle);
                                onChange({ cycle });
                            }}
                        >
                            <option value="monthly">
                                {t('admin-billing.agreements.wizard.monthly')}
                            </option>
                            <option value="annual">
                                {t('admin-billing.agreements.wizard.annual')}
                            </option>
                        </select>
                    </>
                )}
            </form.Field>
            <form.Subscribe selector={(state) => state.values}>
                {(value) => {
                    const result = validateAgreementCharge({
                        ...value,
                        defaults,
                        previousNotEnded
                    });
                    return (
                        <>
                            {amountBlurred && result.amountInvalid && (
                                <p role="alert">
                                    {t('admin-billing.agreements.wizard.invalidAmount')}
                                </p>
                            )}
                            {amountBlurred && result.rangeInvalid && (
                                <p role="alert">
                                    {t('admin-billing.agreements.wizard.amountOutOfRange', {
                                        min: formatAgreementAmount({
                                            amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR
                                        }),
                                        max: formatAgreementAmount({
                                            amountMinor: defaults.maxChargeMinor
                                        })
                                    })}
                                </p>
                            )}
                            {value.paymentMethod === 'CARD' && (
                                <form.Field name="grace">
                                    {(field) => (
                                        <>
                                            <Label htmlFor="agreement-grace">
                                                {t('admin-billing.agreements.wizard.grace')}
                                            </Label>
                                            <Input
                                                id="agreement-grace"
                                                type="number"
                                                min={0}
                                                max={AGREEMENT_CYCLE_MIN_DAYS[value.cycle] - 1}
                                                value={field.state.value}
                                                onChange={(event) => {
                                                    field.handleChange(event.target.value);
                                                    onChange({
                                                        graceDays: Number(event.target.value)
                                                    });
                                                }}
                                            />
                                            {result.graceInvalid && (
                                                <p role="alert">
                                                    {t(
                                                        'admin-billing.agreements.wizard.invalidGrace',
                                                        {
                                                            max:
                                                                AGREEMENT_CYCLE_MIN_DAYS[
                                                                    value.cycle
                                                                ] - 1
                                                        }
                                                    )}
                                                </p>
                                            )}
                                        </>
                                    )}
                                </form.Field>
                            )}
                            {value.paymentMethod === 'MANUAL' && (
                                <section className="space-y-2">
                                    <p>{t('admin-billing.agreements.terms.calendarRule')}</p>
                                    <h3>{t('admin-billing.agreements.wizard.howToPay')}</h3>
                                    <p className="whitespace-pre-wrap">
                                        {instructions.trim() ||
                                            t('admin-billing.agreements.wizard.emptyInstructions')}
                                    </p>
                                    {result.previousInvalid && (
                                        <p role="alert">
                                            {t(
                                                'admin-billing.agreements.reasons.AGREEMENT_PREVIOUS_NOT_ENDED'
                                            )}
                                        </p>
                                    )}
                                </section>
                            )}
                            {onNext ? (
                                <Button
                                    type="submit"
                                    disabled={!result.valid}
                                >
                                    {t('admin-billing.agreements.wizard.next')}
                                </Button>
                            ) : (
                                <p role="status">
                                    {t('admin-billing.agreements.wizard.incomplete')}
                                </p>
                            )}
                        </>
                    );
                }}
            </form.Subscribe>
        </form>
    );
}
