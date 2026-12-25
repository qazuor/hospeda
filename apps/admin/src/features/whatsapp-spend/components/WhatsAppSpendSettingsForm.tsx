/**
 * Editor of the `whatsapp.spendAlert` setting: thresholds, price per Meta
 * category and recipients (HOS-3020).
 */
import { WHATSAPP_PRICING_CATEGORIES, type WhatsAppSpendAlertSettings } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { formValuesToSettings, settingsToFormValues } from '../form-values';

export interface WhatsAppSpendSettingsFormProps {
    /** The stored setting, `null` when never saved. */
    readonly stored: WhatsAppSpendAlertSettings | null;
    readonly onSave: (settings: WhatsAppSpendAlertSettings) => Promise<unknown>;
}

export function WhatsAppSpendSettingsForm({ stored, onSave }: WhatsAppSpendSettingsFormProps) {
    const { t } = useTranslations();
    const [result, setResult] = useState<
        'saved' | 'failed' | 'thresholds' | 'prices' | 'recipients' | null
    >(null);
    const form = useForm({
        defaultValues: settingsToFormValues(stored),
        onSubmit: async ({ value }) => {
            const built = formValuesToSettings({ values: value, stored });
            if (!built.ok) {
                setResult(built.field);
                return;
            }
            try {
                await onSave(built.settings);
                setResult('saved');
            } catch {
                setResult('failed');
            }
        }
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
                    <Input
                        id={id}
                        value={field.state.value ?? ''}
                        onBlur={field.handleBlur}
                        onChange={(event) => {
                            setResult(null);
                            field.handleChange(event.target.value);
                        }}
                    />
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
                    onSubmit={(event) => {
                        event.preventDefault();
                        void form.handleSubmit();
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
                    {result && (
                        <p
                            role="status"
                            className={result === 'saved' ? 'text-sm' : 'text-destructive text-sm'}
                        >
                            {t(`admin-pages.whatsappSpend.form.result.${result}`)}
                        </p>
                    )}
                    <Button type="submit">{t('admin-pages.whatsappSpend.form.save')}</Button>
                </form>
            </CardContent>
        </Card>
    );
}
