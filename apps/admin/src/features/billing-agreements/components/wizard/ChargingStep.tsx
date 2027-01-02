import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementCreateRequest,
    type AgreementDefaultsValue,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import {
    MAX_AGREEMENT_AMOUNT_MINOR,
    parseAgreementAmount,
    validateAgreementCharge
} from '../../lib/agreement-amount';
import { formatAgreementAmount } from '../../lib/agreement-format';
import {
    type AgreementWizardDraft,
    agreementDraftToRequest
} from '../../lib/agreement-wizard-draft';

/** Typed grace days; an empty field is no answer, not zero days. */
const graceOf = (text: string) => (/^\d+$/.test(text) ? Number(text) : null);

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
    readonly onNext: (request: AgreementCreateRequest) => void;
}) {
    const { t } = useTranslations();
    // A prefilled amount staff cannot send says why on arrival, not after leaving the field.
    const [amountBlurred, setAmountBlurred] = useState(() => {
        if (draft.amountMinor === null) return false;
        const prefilled = validateAgreementCharge({
            paymentMethod: draft.paymentMethod,
            amount: String(draft.amountMinor / 100),
            cycle: draft.cycle,
            grace: '',
            defaults,
            previousNotEnded
        });
        return prefilled.amountInvalid || prefilled.rangeInvalid;
    });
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
                onNext(parsed);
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
                                                    : graceOf(form.state.values.grace)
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
                {(field) => {
                    const understood = parseAgreementAmount({ text: field.state.value });
                    return (
                        <div>
                            <Label htmlFor="agreement-amount">
                                {t('admin-billing.agreements.wizard.amount')}
                            </Label>
                            <Input
                                id="agreement-amount"
                                inputMode="numeric"
                                autoComplete="off"
                                aria-describedby="agreement-amount-hint"
                                onBlur={() => setAmountBlurred(true)}
                                value={field.state.value}
                                onChange={(event) => {
                                    const amount = event.target.value;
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
                            <p
                                id="agreement-amount-hint"
                                aria-live="polite"
                                className="text-muted-foreground text-sm"
                            >
                                {understood === null
                                    ? t('admin-billing.agreements.wizard.amountHint')
                                    : t('admin-billing.agreements.wizard.amountUnderstood', {
                                          amount: formatAgreementAmount({ amountMinor: understood })
                                      })}
                            </p>
                        </div>
                    );
                }}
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
                                    event.target.value === 'annual'
                                        ? 'annual'
                                        : event.target.value === 'monthly'
                                          ? 'monthly'
                                          : '';
                                field.handleChange(cycle);
                                onChange({ cycle });
                            }}
                        >
                            {field.state.value === '' && (
                                <option value="">
                                    {t('admin-billing.agreements.terms.cycle')}
                                </option>
                            )}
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
                                    {t('admin-billing.agreements.wizard.invalidAmount', {
                                        max: formatAgreementAmount({
                                            amountMinor: MAX_AGREEMENT_AMOUNT_MINOR
                                        })
                                    })}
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
                                                max={
                                                    value.cycle
                                                        ? AGREEMENT_CYCLE_MIN_DAYS[value.cycle] - 1
                                                        : undefined
                                                }
                                                value={field.state.value}
                                                onChange={(event) => {
                                                    field.handleChange(event.target.value);
                                                    onChange({
                                                        graceDays: graceOf(event.target.value)
                                                    });
                                                }}
                                            />
                                            {result.graceInvalid && value.cycle && (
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
                            <Button
                                type="submit"
                                disabled={!result.valid}
                            >
                                {t('admin-billing.agreements.wizard.next')}
                            </Button>
                        </>
                    );
                }}
            </form.Subscribe>
        </form>
    );
}
