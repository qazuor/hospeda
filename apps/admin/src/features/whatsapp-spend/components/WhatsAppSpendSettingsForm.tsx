/**
 * Editor of the `whatsapp.spendAlert` setting: thresholds, price per Meta
 * category and recipients (HOS-3020).
 */
import { WHATSAPP_PRICING_CATEGORIES, type WhatsAppSpendAlertSettings } from '@repo/schemas';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { FieldNotice, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import {
    formValuesToSettings,
    type SpendSettingsFormValues,
    settingsToFormValues
} from '../form-values';
import { inputToMicro } from '../format';

export interface WhatsAppSpendSettingsFormProps {
    /** The stored setting, `null` when never saved. */
    readonly stored: WhatsAppSpendAlertSettings | null;
    readonly onSave: (settings: WhatsAppSpendAlertSettings) => Promise<unknown>;
}

export function WhatsAppSpendSettingsForm({ stored, onSave }: WhatsAppSpendSettingsFormProps) {
    const { t } = useTranslations();
    const [saved, setSaved] = useState(false);
    const { form, formProps, noticeProps, errors, clearNotice, isSubmitting } = useAppForm({
        schema: z.custom<SpendSettingsFormValues>().transform((values, ctx) => {
            const built = formValuesToSettings({ values, stored });
            if (built.ok) return built.settings;
            // The mapping names the price list, not the category: find the unreadable one.
            const path =
                built.field === 'prices'
                    ? [
                          'prices',
                          WHATSAPP_PRICING_CATEGORIES.find((category) => {
                              const text = values.prices[category]?.trim() ?? '';
                              return text !== '' && inputToMicro(text) === null;
                          }) ?? WHATSAPP_PRICING_CATEGORIES[0]
                      ]
                    : [built.field];
            ctx.issues.push({
                code: 'custom',
                path,
                input: values,
                message: t(`admin-pages.whatsappSpend.form.result.${built.field}`)
            });
            return z.NEVER;
        }),
        defaultValues: settingsToFormValues(stored),
        resetOnSuccess: false,
        onSave: async (settings) => {
            await onSave(settings);
            setSaved(true);
        },
        onSaveError: ({ error }) =>
            refusalOr({ error, t, fallback: t('admin-pages.whatsappSpend.form.result.failed') })
    });

    const textField = ({
        name,
        id,
        label,
        help
    }: {
        readonly name: 'thresholds' | 'recipients' | `prices.${string}`;
        readonly id: string;
        readonly label: string;
        readonly help?: string;
    }) => (
        <form.Field name={name as 'thresholds'}>
            {(field) => (
                <div className="space-y-1">
                    <Label htmlFor={id}>{label}</Label>
                    <FieldNotice
                        name={name}
                        errors={errors}
                    >
                        {(props) => (
                            <Input
                                {...props}
                                id={id}
                                value={field.state.value ?? ''}
                                onBlur={field.handleBlur}
                                onChange={(event) => {
                                    setSaved(false);
                                    clearNotice();
                                    field.handleChange(event.target.value);
                                }}
                            />
                        )}
                    </FieldNotice>
                    {help && <p className="text-muted-foreground text-xs">{help}</p>}
                </div>
            )}
        </form.Field>
    );

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-pages.whatsappSpend.form.title')}</CardTitle>
            </CardHeader>
            <CardContent>
                <form
                    className="space-y-4"
                    data-testid="whatsapp-spend-form"
                    {...formProps}
                    onSubmit={(event) => {
                        setSaved(false);
                        void formProps.onSubmit(event);
                    }}
                >
                    {textField({
                        name: 'thresholds',
                        id: 'spend-thresholds',
                        label: t('admin-pages.whatsappSpend.form.thresholds'),
                        help: t('admin-pages.whatsappSpend.form.thresholdsHelp')
                    })}
                    <fieldset className="space-y-2">
                        <legend className="font-medium text-sm">
                            {t('admin-pages.whatsappSpend.form.prices')}
                        </legend>
                        <p className="text-muted-foreground text-xs">
                            {t('admin-pages.whatsappSpend.form.pricesHelp')}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {WHATSAPP_PRICING_CATEGORIES.map((category) => (
                                <div key={category}>
                                    {textField({
                                        name: `prices.${category}`,
                                        id: `spend-price-${category}`,
                                        label: category
                                    })}
                                </div>
                            ))}
                        </div>
                    </fieldset>
                    {textField({
                        name: 'recipients',
                        id: 'spend-recipients',
                        label: t('admin-pages.whatsappSpend.form.recipients'),
                        help: t('admin-pages.whatsappSpend.form.recipientsHelp')
                    })}
                    <SubmitNotice {...noticeProps} />
                    {saved && (
                        <p
                            role="status"
                            className="text-sm"
                        >
                            {t('admin-pages.whatsappSpend.form.result.saved')}
                        </p>
                    )}
                    <Button
                        type="submit"
                        disabled={isSubmitting}
                    >
                        {t('admin-pages.whatsappSpend.form.save')}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}
