/**
 * Fetch Config Form
 *
 * Form for managing exchange rate configuration settings.
 * Uses TanStack Form with controlled inputs.
 */

import type { ApiErrorShape } from '@repo/i18n';
import { LoaderIcon } from '@repo/icons';
import { ExchangeRateConfigUpdateInputSchema } from '@repo/schemas';
import { useEffect } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { translateAdminApiError } from '@/lib/errors';
import { FieldNotice, SubmitNotice, useAppForm, useFormValues } from '@/lib/forms';
import type { ExchangeRateConfig, ExchangeRateConfigUpdateInput } from '../types';
import { ExchangeRateTypeEnum } from '../types';

interface FetchConfigFormProps {
    config: ExchangeRateConfig | null;
    onSubmit: (payload: ExchangeRateConfigUpdateInput) => Promise<void>;
    isSubmitting?: boolean;
}

const fetchConfigSchema = z
    .object({
        defaultRateType: z.enum(ExchangeRateTypeEnum),
        dolarApiFetchIntervalMinutes: z
            .number()
            .min(5, 'admin-billing.exchangeRates.fetchConfig.validationDolarApi')
            .max(60, 'admin-billing.exchangeRates.fetchConfig.validationDolarApi'),
        exchangeRateApiFetchIntervalHours: z
            .number()
            .min(1, 'admin-billing.exchangeRates.fetchConfig.validationExchangeRateApi')
            .max(24, 'admin-billing.exchangeRates.fetchConfig.validationExchangeRateApi'),
        showConversionDisclaimer: z.boolean(),
        disclaimerText: z.string(),
        enableAutoFetch: z.boolean()
    })
    .transform(
        (value): z.input<typeof ExchangeRateConfigUpdateInputSchema> => ({
            ...value,
            disclaimerText: value.disclaimerText || null
        })
    )
    .pipe(ExchangeRateConfigUpdateInputSchema);

export function FetchConfigForm({ config, onSubmit, isSubmitting = false }: FetchConfigFormProps) {
    const { addToast } = useToast();
    const { t } = useTranslations();

    const {
        form,
        formProps,
        noticeProps,
        errors,
        isSubmitting: saving
    } = useAppForm({
        schema: fetchConfigSchema,
        resetOnSuccess: false,
        defaultValues: {
            defaultRateType:
                (config?.defaultRateType as ExchangeRateTypeEnum) || ExchangeRateTypeEnum.OFICIAL,
            dolarApiFetchIntervalMinutes: config?.dolarApiFetchIntervalMinutes || 15,
            exchangeRateApiFetchIntervalHours: config?.exchangeRateApiFetchIntervalHours || 6,
            showConversionDisclaimer: config?.showConversionDisclaimer ?? true,
            disclaimerText: config?.disclaimerText || '',
            enableAutoFetch: config?.enableAutoFetch ?? true
        },
        onSave: async (payload) => {
            await onSubmit(payload);

            addToast({
                title: t('admin-billing.exchangeRates.fetchConfig.successTitle'),
                message: t('admin-billing.exchangeRates.fetchConfig.successMessage'),
                variant: 'success'
            });
        },
        onSaveError: ({ error }) =>
            translateAdminApiError({
                error: error as ApiErrorShape,
                t,
                fallback: t('admin-billing.exchangeRates.fetchConfig.errorMessage')
            })
    });
    const { showConversionDisclaimer: showDisclaimerValue } = useFormValues({ form });

    // Update form when config changes
    useEffect(() => {
        if (config) {
            form.setFieldValue('defaultRateType', config.defaultRateType as ExchangeRateTypeEnum);
            form.setFieldValue('dolarApiFetchIntervalMinutes', config.dolarApiFetchIntervalMinutes);
            form.setFieldValue(
                'exchangeRateApiFetchIntervalHours',
                config.exchangeRateApiFetchIntervalHours
            );
            form.setFieldValue('showConversionDisclaimer', config.showConversionDisclaimer);
            form.setFieldValue('disclaimerText', config.disclaimerText || '');
            form.setFieldValue('enableAutoFetch', config.enableAutoFetch);
        }
    }, [config, form]);

    if (!config) {
        return (
            <div className="rounded-lg border bg-card p-6 text-center">
                <p className="text-muted-foreground">
                    {t('admin-billing.exchangeRates.fetchConfig.loading')}
                </p>
            </div>
        );
    }

    return (
        <form
            {...formProps}
            className="space-y-8"
        >
            {/* Default Rate Type */}
            <div className="rounded-lg border bg-card p-6">
                <h3 className="mb-4 font-semibold text-lg">
                    {t('admin-billing.exchangeRates.fetchConfig.sections.defaultRateType')}
                </h3>
                <form.Field name="defaultRateType">
                    {(field) => (
                        <div>
                            <Label htmlFor="defaultRateType">
                                {t(
                                    'admin-billing.exchangeRates.fetchConfig.fields.defaultRateType'
                                )}
                            </Label>
                            <Select
                                value={field.state.value}
                                onValueChange={(value) =>
                                    field.handleChange(value as ExchangeRateTypeEnum)
                                }
                            >
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <SelectTrigger
                                            {...props}
                                            id="defaultRateType"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                    )}
                                </FieldNotice>
                                <SelectContent>
                                    <SelectItem value="oficial">
                                        {t('admin-billing.exchangeRates.rateTypes.oficial')}
                                    </SelectItem>
                                    <SelectItem value="blue">
                                        {t('admin-billing.exchangeRates.rateTypes.blue')}
                                    </SelectItem>
                                    <SelectItem value="mep">
                                        {t('admin-billing.exchangeRates.rateTypes.mep')}
                                    </SelectItem>
                                    <SelectItem value="ccl">
                                        {t('admin-billing.exchangeRates.rateTypes.ccl')}
                                    </SelectItem>
                                    <SelectItem value="tarjeta">
                                        {t('admin-billing.exchangeRates.rateTypes.tarjeta')}
                                    </SelectItem>
                                    <SelectItem value="standard">
                                        {t('admin-billing.exchangeRates.rateTypes.standard')}
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                            <p className="mt-2 text-muted-foreground text-sm">
                                {t(
                                    'admin-billing.exchangeRates.fetchConfig.fields.defaultRateTypeHint'
                                )}
                            </p>
                        </div>
                    )}
                </form.Field>
            </div>

            {/* Fetch Intervals */}
            <div className="rounded-lg border bg-card p-6">
                <h3 className="mb-4 font-semibold text-lg">
                    {t('admin-billing.exchangeRates.fetchConfig.sections.fetchIntervals')}
                </h3>
                <div className="grid gap-6 md:grid-cols-2">
                    <form.Field name="dolarApiFetchIntervalMinutes">
                        {(field) => (
                            <div>
                                <Label htmlFor="dolarApiFetchIntervalMinutes">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.dolarApiInterval'
                                    )}
                                </Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id="dolarApiFetchIntervalMinutes"
                                            type="number"
                                            min={5}
                                            max={60}
                                            value={field.state.value}
                                            onChange={(e) =>
                                                field.handleChange(Number(e.target.value))
                                            }
                                            onBlur={field.handleBlur}
                                        />
                                    )}
                                </FieldNotice>
                                <p className="mt-2 text-muted-foreground text-sm">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.dolarApiIntervalHint'
                                    )}
                                </p>
                            </div>
                        )}
                    </form.Field>

                    <form.Field name="exchangeRateApiFetchIntervalHours">
                        {(field) => (
                            <div>
                                <Label htmlFor="exchangeRateApiFetchIntervalHours">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.exchangeRateApiInterval'
                                    )}
                                </Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id="exchangeRateApiFetchIntervalHours"
                                            type="number"
                                            min={1}
                                            max={24}
                                            value={field.state.value}
                                            onChange={(e) =>
                                                field.handleChange(Number(e.target.value))
                                            }
                                            onBlur={field.handleBlur}
                                        />
                                    )}
                                </FieldNotice>
                                <p className="mt-2 text-muted-foreground text-sm">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.exchangeRateApiIntervalHint'
                                    )}
                                </p>
                            </div>
                        )}
                    </form.Field>
                </div>
            </div>

            {/* Disclaimer Settings */}
            <div className="rounded-lg border bg-card p-6">
                <h3 className="mb-4 font-semibold text-lg">
                    {t('admin-billing.exchangeRates.fetchConfig.sections.disclaimer')}
                </h3>
                <div className="space-y-6">
                    <form.Field name="showConversionDisclaimer">
                        {(field) => (
                            <div className="flex items-center justify-between">
                                <div className="space-y-1">
                                    <Label htmlFor="showConversionDisclaimer">
                                        {t(
                                            'admin-billing.exchangeRates.fetchConfig.fields.showDisclaimer'
                                        )}
                                    </Label>
                                    <p className="text-muted-foreground text-sm">
                                        {t(
                                            'admin-billing.exchangeRates.fetchConfig.fields.showDisclaimerHint'
                                        )}
                                    </p>
                                </div>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Switch
                                            {...props}
                                            id="showConversionDisclaimer"
                                            checked={field.state.value}
                                            onCheckedChange={field.handleChange}
                                        />
                                    )}
                                </FieldNotice>
                            </div>
                        )}
                    </form.Field>

                    {showDisclaimerValue === true && (
                        <form.Field name="disclaimerText">
                            {(field) => (
                                <div>
                                    <Label htmlFor="disclaimerText">
                                        {t(
                                            'admin-billing.exchangeRates.fetchConfig.fields.disclaimerText'
                                        )}
                                    </Label>
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Textarea
                                                {...props}
                                                id="disclaimerText"
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                placeholder={t(
                                                    'admin-common.placeholders.billing.exchangeRateDisclaimer'
                                                )}
                                                rows={4}
                                            />
                                        )}
                                    </FieldNotice>
                                    <p className="mt-2 text-muted-foreground text-sm">
                                        {t(
                                            'admin-billing.exchangeRates.fetchConfig.fields.disclaimerTextHint'
                                        )}
                                    </p>
                                </div>
                            )}
                        </form.Field>
                    )}
                </div>
            </div>

            {/* Auto Fetch Setting */}
            <div className="rounded-lg border bg-card p-6">
                <h3 className="mb-4 font-semibold text-lg">
                    {t('admin-billing.exchangeRates.fetchConfig.sections.autoFetch')}
                </h3>
                <form.Field name="enableAutoFetch">
                    {(field) => (
                        <div className="flex items-center justify-between">
                            <div className="space-y-1">
                                <Label htmlFor="enableAutoFetch">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.enableAutoFetch'
                                    )}
                                </Label>
                                <p className="text-muted-foreground text-sm">
                                    {t(
                                        'admin-billing.exchangeRates.fetchConfig.fields.enableAutoFetchHint'
                                    )}
                                </p>
                            </div>
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <Switch
                                        {...props}
                                        id="enableAutoFetch"
                                        checked={field.state.value}
                                        onCheckedChange={field.handleChange}
                                    />
                                )}
                            </FieldNotice>
                        </div>
                    )}
                </form.Field>
            </div>

            {/* Submit Button */}
            <div className="flex justify-end">
                <Button
                    type="submit"
                    disabled={saving || isSubmitting}
                >
                    {isSubmitting && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                    {t('admin-billing.exchangeRates.fetchConfig.saveButton')}
                </Button>
            </div>
            <SubmitNotice {...noticeProps} />
        </form>
    );
}
