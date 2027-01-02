import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldNotice, withForm } from '@/lib/forms';
import { initialPromoCodeFormValues, type PromoCodeFormValues } from './promo-code-form-values';

/** Code and effect controls for the action 21 create form. */
export const PromoCodeEffectFields = withForm({
    defaultValues: initialPromoCodeFormValues,
    props: { t: (key: string) => key, errors: {} as Readonly<Record<string, string>> },
    render: function PromoCodeEffectSection({ form, t, errors }) {
        return (
            <>
                <form.Field name="code">
                    {(field) => (
                        <div className="space-y-1">
                            <Label htmlFor={field.name}>
                                {t('admin-billing.promoCodes.editor.form.code')}
                            </Label>
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <Input
                                        {...props}
                                        id={field.name}
                                        value={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(event.target.value.toUpperCase())
                                        }
                                    />
                                )}
                            </FieldNotice>
                        </div>
                    )}
                </form.Field>
                <form.Field name="kind">
                    {(field) => (
                        <div className="space-y-1">
                            <Label htmlFor={field.name}>
                                {t('admin-billing.promoCodes.editor.form.effectKind')}
                            </Label>
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(a11y) => (
                                    <select
                                        {...a11y}
                                        id={field.name}
                                        className="h-10 w-full rounded-md border bg-background px-3"
                                        value={field.state.value}
                                        onChange={(event) => {
                                            const next = event.target
                                                .value as PromoCodeFormValues['kind'];
                                            field.handleChange(next);
                                            // A system code only makes sense as a discount.
                                            if (next !== 'DISCOUNT')
                                                form.setFieldValue('referralReferee', false);
                                        }}
                                    >
                                        <option value="DISCOUNT">
                                            {t('admin-billing.promoCodes.editor.form.discount')}
                                        </option>
                                        <option value="TRIAL_EXTENSION">
                                            {t(
                                                'admin-billing.promoCodes.editor.form.trialExtension'
                                            )}
                                        </option>
                                    </select>
                                )}
                            </FieldNotice>
                        </div>
                    )}
                </form.Field>
                <form.Subscribe selector={(state) => state.values.kind}>
                    {(kind) =>
                        kind === 'DISCOUNT' ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <form.Field name="discountKind">
                                    {(field) => (
                                        <div className="space-y-1">
                                            <Label htmlFor={field.name}>
                                                {t(
                                                    'admin-billing.promoCodes.editor.form.discountKind'
                                                )}
                                            </Label>
                                            <FieldNotice
                                                name={field.name}
                                                errors={errors}
                                            >
                                                {(a11y) => (
                                                    <select
                                                        {...a11y}
                                                        id={field.name}
                                                        className="h-10 w-full rounded-md border bg-background px-3"
                                                        value={field.state.value}
                                                        onChange={(event) =>
                                                            field.handleChange(
                                                                event.target
                                                                    .value as PromoCodeFormValues['discountKind']
                                                            )
                                                        }
                                                    >
                                                        <option value="PERCENTAGE">
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.percentage'
                                                            )}
                                                        </option>
                                                        <option value="FIXED">
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.fixed'
                                                            )}
                                                        </option>
                                                    </select>
                                                )}
                                            </FieldNotice>
                                        </div>
                                    )}
                                </form.Field>
                                <form.Field name="value">
                                    {(field) => (
                                        <div className="space-y-1">
                                            <Label htmlFor={field.name}>
                                                {t('admin-billing.promoCodes.editor.form.value')}
                                            </Label>
                                            <FieldNotice
                                                name={field.name}
                                                errors={errors}
                                            >
                                                {(props) => (
                                                    <Input
                                                        {...props}
                                                        id={field.name}
                                                        inputMode="decimal"
                                                        value={field.state.value}
                                                        onChange={(event) =>
                                                            field.handleChange(event.target.value)
                                                        }
                                                    />
                                                )}
                                            </FieldNotice>
                                        </div>
                                    )}
                                </form.Field>
                                <form.Field name="durationKind">
                                    {(field) => (
                                        <div className="space-y-1">
                                            <Label htmlFor={field.name}>
                                                {t('admin-billing.promoCodes.editor.form.duration')}
                                            </Label>
                                            <FieldNotice
                                                name={field.name}
                                                errors={errors}
                                            >
                                                {(a11y) => (
                                                    <select
                                                        {...a11y}
                                                        id={field.name}
                                                        className="h-10 w-full rounded-md border bg-background px-3"
                                                        value={field.state.value}
                                                        onChange={(event) =>
                                                            field.handleChange(
                                                                event.target
                                                                    .value as PromoCodeFormValues['durationKind']
                                                            )
                                                        }
                                                    >
                                                        <option value="FIRST_CHARGE">
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.firstCharge'
                                                            )}
                                                        </option>
                                                        <option value="N_CHARGES">
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.nCharges'
                                                            )}
                                                        </option>
                                                        <option value="FOREVER">
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.forever'
                                                            )}
                                                        </option>
                                                    </select>
                                                )}
                                            </FieldNotice>
                                        </div>
                                    )}
                                </form.Field>
                                <form.Subscribe selector={(state) => state.values.durationKind}>
                                    {(duration) =>
                                        duration === 'N_CHARGES' ? (
                                            <form.Field name="durationCharges">
                                                {(field) => (
                                                    <div className="space-y-1">
                                                        <Label htmlFor={field.name}>
                                                            {t(
                                                                'admin-billing.promoCodes.editor.form.chargeCount'
                                                            )}
                                                        </Label>
                                                        <FieldNotice
                                                            name={field.name}
                                                            errors={errors}
                                                        >
                                                            {(props) => (
                                                                <Input
                                                                    {...props}
                                                                    id={field.name}
                                                                    type="number"
                                                                    min="1"
                                                                    value={field.state.value}
                                                                    onChange={(event) =>
                                                                        field.handleChange(
                                                                            event.target.value
                                                                        )
                                                                    }
                                                                />
                                                            )}
                                                        </FieldNotice>
                                                    </div>
                                                )}
                                            </form.Field>
                                        ) : null
                                    }
                                </form.Subscribe>
                            </div>
                        ) : (
                            <form.Field name="extensionDays">
                                {(field) => (
                                    <div className="space-y-1">
                                        <Label htmlFor={field.name}>
                                            {t(
                                                'admin-billing.promoCodes.editor.form.extensionDays'
                                            )}
                                        </Label>
                                        <FieldNotice
                                            name={field.name}
                                            errors={errors}
                                        >
                                            {(props) => (
                                                <Input
                                                    {...props}
                                                    id={field.name}
                                                    type="number"
                                                    min="1"
                                                    value={field.state.value}
                                                    onChange={(event) =>
                                                        field.handleChange(event.target.value)
                                                    }
                                                />
                                            )}
                                        </FieldNotice>
                                    </div>
                                )}
                            </form.Field>
                        )
                    }
                </form.Subscribe>
                <form.Subscribe selector={(state) => state.values.kind}>
                    {(kind) => (
                        <form.Field name="referralReferee">
                            {(field) => (
                                <div className="space-y-1">
                                    <label
                                        className="flex items-center gap-2"
                                        htmlFor="promo-referral-referee"
                                    >
                                        <FieldNotice
                                            name={field.name}
                                            errors={errors}
                                        >
                                            {(a11y) => (
                                                <input
                                                    {...a11y}
                                                    id="promo-referral-referee"
                                                    type="checkbox"
                                                    data-testid="promo-code-referral-referee"
                                                    disabled={kind !== 'DISCOUNT'}
                                                    checked={
                                                        kind === 'DISCOUNT' && field.state.value
                                                    }
                                                    onChange={(event) =>
                                                        field.handleChange(event.target.checked)
                                                    }
                                                />
                                            )}
                                        </FieldNotice>
                                        {t('admin-billing.promoCodes.editor.form.referralReferee')}
                                    </label>
                                    <p className="text-muted-foreground text-sm">
                                        {t(
                                            'admin-billing.promoCodes.editor.form.referralRefereeHelp'
                                        )}
                                    </p>
                                </div>
                            )}
                        </form.Field>
                    )}
                </form.Subscribe>
            </>
        );
    }
});
