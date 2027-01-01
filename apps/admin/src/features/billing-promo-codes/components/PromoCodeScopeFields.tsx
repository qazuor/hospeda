import { VerticalEnum } from '@repo/schemas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldNotice, withForm } from '@/lib/forms';
import { initialPromoCodeFormValues } from './promo-code-form-values';

/** Reach, quota, validity and promo-only stacking controls. */
export const PromoCodeScopeFields = withForm({
    defaultValues: initialPromoCodeFormValues,
    props: { t: (key: string) => key, errors: {} as Readonly<Record<string, string>> },
    render: function PromoCodeScopeSection({ form, t, errors }) {
        return (
            <>
                <form.Field name="allVerticals">
                    {(field) => (
                        <label
                            className="flex items-center gap-2"
                            htmlFor="promo-all-verticals"
                        >
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(a11y) => (
                                    <input
                                        {...a11y}
                                        id="promo-all-verticals"
                                        type="checkbox"
                                        checked={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(event.target.checked)
                                        }
                                    />
                                )}
                            </FieldNotice>
                            {t('admin-billing.promoCodes.editor.form.allVerticals')}
                        </label>
                    )}
                </form.Field>
                <form.Subscribe selector={(state) => state.values.allVerticals}>
                    {(all) =>
                        all ? null : (
                            <fieldset className="space-y-2">
                                <legend className="font-medium text-sm">
                                    {t('admin-billing.promoCodes.editor.form.verticals')}
                                </legend>
                                {Object.values(VerticalEnum).map((vertical) => (
                                    <form.Field
                                        key={vertical}
                                        name="verticals"
                                    >
                                        {(field) => (
                                            <label
                                                className="flex items-center gap-2"
                                                htmlFor={`promo-vertical-${vertical}`}
                                            >
                                                <FieldNotice
                                                    name={field.name}
                                                    errors={errors}
                                                >
                                                    {(a11y) => (
                                                        <input
                                                            {...a11y}
                                                            id={`promo-vertical-${vertical}`}
                                                            type="checkbox"
                                                            checked={field.state.value.includes(
                                                                vertical
                                                            )}
                                                            onChange={(event) =>
                                                                field.handleChange(
                                                                    event.target.checked
                                                                        ? [
                                                                              ...field.state.value,
                                                                              vertical
                                                                          ]
                                                                        : field.state.value.filter(
                                                                              (value) =>
                                                                                  value !== vertical
                                                                          )
                                                                )
                                                            }
                                                        />
                                                    )}
                                                </FieldNotice>
                                                {t(
                                                    `admin-billing.promoCodes.editor.verticals.${vertical}`
                                                )}
                                            </label>
                                        )}
                                    </form.Field>
                                ))}
                            </fieldset>
                        )
                    }
                </form.Subscribe>
                <form.Field name="totalQuota">
                    {(field) => (
                        <div className="space-y-1">
                            <Label htmlFor={field.name}>
                                {t('admin-billing.promoCodes.editor.form.totalQuota')}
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
                                        placeholder={t('admin-billing.promoCodes.editor.unlimited')}
                                        value={field.state.value}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                )}
                            </FieldNotice>
                            <p className="text-muted-foreground text-sm">
                                {t('admin-billing.promoCodes.editor.form.onePerPerson')}
                            </p>
                        </div>
                    )}
                </form.Field>
                <div className="grid gap-3 sm:grid-cols-2">
                    <form.Field name="validFrom">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={field.name}>
                                    {t('admin-billing.promoCodes.editor.form.validFrom')}
                                </Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id={field.name}
                                            type="date"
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
                    <form.Field name="validUntil">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={field.name}>
                                    {t('admin-billing.promoCodes.editor.form.validUntil')}
                                </Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id={field.name}
                                            type="date"
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                        />
                                    )}
                                </FieldNotice>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-billing.promoCodes.editor.form.noEndDate')}
                                </p>
                            </div>
                        )}
                    </form.Field>
                </div>
                <form.Field name="stackable">
                    {(field) => (
                        <label
                            className="flex items-center gap-2"
                            htmlFor="promo-stackable"
                        >
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(a11y) => (
                                    <input
                                        {...a11y}
                                        id="promo-stackable"
                                        type="checkbox"
                                        checked={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(event.target.checked)
                                        }
                                    />
                                )}
                            </FieldNotice>
                            {t('admin-billing.promoCodes.editor.form.stackable')}
                        </label>
                    )}
                </form.Field>
                <form.Field name="usableWithAnotherActive">
                    {(field) => (
                        <label
                            className="flex items-center gap-2"
                            htmlFor="promo-usable-with-another"
                        >
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(a11y) => (
                                    <input
                                        {...a11y}
                                        id="promo-usable-with-another"
                                        type="checkbox"
                                        checked={field.state.value}
                                        onChange={(event) =>
                                            field.handleChange(event.target.checked)
                                        }
                                    />
                                )}
                            </FieldNotice>
                            {t('admin-billing.promoCodes.editor.form.usableWithAnother')}
                        </label>
                    )}
                </form.Field>
                <p className="text-muted-foreground text-sm">
                    {t('admin-billing.promoCodes.editor.form.stackableHelp')}
                </p>
            </>
        );
    }
});
