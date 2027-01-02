/**
 * Manual Override Dialog
 *
 * Modal dialog for creating manual exchange rate overrides.
 * Uses TanStack Form for form management.
 */

import type { ApiErrorShape } from '@repo/i18n';
import { formatNumber } from '@repo/i18n';
import { LoaderIcon } from '@repo/icons';
import { ExchangeRateCreateInputSchema } from '@repo/schemas';
import { useEffect } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { translateAdminApiError } from '@/lib/errors';
import { FieldNotice, fieldErrorText, SubmitNotice, useAppForm } from '@/lib/forms';
import type { ExchangeRateCreateInput } from '../types';
import { ExchangeRateSourceEnum, ExchangeRateTypeEnum, PriceCurrencyEnum } from '../types';

interface ManualOverrideDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSubmit: (payload: ExchangeRateCreateInput) => Promise<void>;
    isSubmitting?: boolean;
}

const manualRateSchema = z
    .object({
        fromCurrency: z.enum(PriceCurrencyEnum),
        toCurrency: z.enum(PriceCurrencyEnum),
        rate: z
            .number()
            .positive('admin-billing.exchangeRates.manualOverrideDialog.validationRatePositive'),
        rateType: z.enum(ExchangeRateTypeEnum),
        expiresAt: z.string()
    })
    .transform(
        ({ expiresAt, ...value }): z.input<typeof ExchangeRateCreateInputSchema> => ({
            ...value,
            inverseRate: 1 / value.rate,
            source: ExchangeRateSourceEnum.MANUAL,
            isManualOverride: true,
            fetchedAt: new Date(),
            expiresAt: expiresAt ? new Date(expiresAt) : null
        })
    )
    .pipe(ExchangeRateCreateInputSchema);

export function ManualOverrideDialog({
    open,
    onOpenChange,
    onSubmit,
    isSubmitting = false
}: ManualOverrideDialogProps) {
    const { addToast } = useToast();
    const { t, locale } = useTranslations();

    const {
        form,
        formProps,
        noticeProps,
        errors,
        isSubmitting: saving,
        clearNotice
    } = useAppForm({
        schema: manualRateSchema,
        defaultValues: {
            fromCurrency: PriceCurrencyEnum.USD,
            toCurrency: PriceCurrencyEnum.ARS,
            rate: 0,
            rateType: ExchangeRateTypeEnum.OFICIAL,
            expiresAt: '' // ISO datetime-local format
        },
        onSave: async (payload) => {
            await onSubmit(payload);

            addToast({
                title: t('admin-billing.exchangeRates.manualOverrideDialog.successTitle'),
                message: t('admin-billing.exchangeRates.manualOverrideDialog.successMessage'),
                variant: 'success'
            });

            onOpenChange(false);
        },
        onSaveError: ({ error }) =>
            translateAdminApiError({
                error: error as ApiErrorShape,
                t,
                fallback: t('admin-billing.exchangeRates.manualOverrideDialog.errorMessage')
            })
    });

    // Reset form when dialog closes
    useEffect(() => {
        if (!open) {
            form.reset();
        }
    }, [open, form]);

    const rateValue = form.state.values.rate;
    const inverseRate =
        rateValue > 0
            ? formatNumber({
                  value: 1 / rateValue,
                  locale,
                  options: { minimumFractionDigits: 6, maximumFractionDigits: 6 }
              })
            : formatNumber({
                  value: 0,
                  locale,
                  options: { minimumFractionDigits: 6, maximumFractionDigits: 6 }
              });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        isPending: saving || isSubmitting,
        onOpenChange: (next) => {
            if (!next) {
                form.reset();
                clearNotice();
            }
            onOpenChange(next);
        }
    });

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {t('admin-billing.exchangeRates.manualOverrideDialog.title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('admin-billing.exchangeRates.manualOverrideDialog.description')}
                    </DialogDescription>
                </DialogHeader>

                <form
                    {...formProps}
                    className="space-y-6"
                >
                    {/* Currency Pair */}
                    <div className="space-y-4">
                        <h3 className="font-medium text-sm">
                            {t(
                                'admin-billing.exchangeRates.manualOverrideDialog.sections.currencyPair'
                            )}
                        </h3>

                        <div className="grid gap-4 md:grid-cols-2">
                            <form.Field name="fromCurrency">
                                {(field) => (
                                    <div>
                                        <Label htmlFor="fromCurrency">
                                            {t(
                                                'admin-billing.exchangeRates.manualOverrideDialog.fields.fromCurrency'
                                            )}{' '}
                                            <span className="text-destructive">*</span>
                                        </Label>
                                        <Select
                                            value={field.state.value}
                                            onValueChange={(value) =>
                                                field.handleChange(value as PriceCurrencyEnum)
                                            }
                                        >
                                            <FieldNotice
                                                name={field.name}
                                                errors={errors}
                                            >
                                                {(props) => (
                                                    <SelectTrigger
                                                        {...props}
                                                        id="fromCurrency"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                )}
                                            </FieldNotice>
                                            <SelectContent>
                                                <SelectItem value="USD">USD</SelectItem>
                                                <SelectItem value="ARS">ARS</SelectItem>
                                                <SelectItem value="BRL">BRL</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                )}
                            </form.Field>

                            <form.Field name="toCurrency">
                                {(field) => (
                                    <div>
                                        <Label htmlFor="toCurrency">
                                            {t(
                                                'admin-billing.exchangeRates.manualOverrideDialog.fields.toCurrency'
                                            )}{' '}
                                            <span className="text-destructive">*</span>
                                        </Label>
                                        <Select
                                            value={field.state.value}
                                            onValueChange={(value) =>
                                                field.handleChange(value as PriceCurrencyEnum)
                                            }
                                        >
                                            <FieldNotice
                                                name={field.name}
                                                errors={errors}
                                            >
                                                {(props) => (
                                                    <SelectTrigger
                                                        {...props}
                                                        id="toCurrency"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                )}
                                            </FieldNotice>
                                            <SelectContent>
                                                <SelectItem value="ARS">ARS</SelectItem>
                                                <SelectItem value="USD">USD</SelectItem>
                                                <SelectItem value="BRL">BRL</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                )}
                            </form.Field>
                        </div>
                    </div>

                    {/* Rate Details */}
                    <div className="space-y-4">
                        <h3 className="font-medium text-sm">
                            {t(
                                'admin-billing.exchangeRates.manualOverrideDialog.sections.rateDetails'
                            )}
                        </h3>

                        <div className="grid gap-4 md:grid-cols-2">
                            <form.Field name="rate">
                                {(field) => (
                                    <div>
                                        <Label htmlFor="rate">
                                            {t(
                                                'admin-billing.exchangeRates.manualOverrideDialog.fields.rate'
                                            )}{' '}
                                            <span className="text-destructive">*</span>
                                        </Label>
                                        <FieldNotice
                                            name={field.name}
                                            errors={errors}
                                        >
                                            {(props) => (
                                                <Input
                                                    {...props}
                                                    id="rate"
                                                    type="number"
                                                    min={0}
                                                    step={0.0001}
                                                    value={field.state.value}
                                                    onChange={(e) =>
                                                        field.handleChange(Number(e.target.value))
                                                    }
                                                    onBlur={field.handleBlur}
                                                    placeholder="1234.5678"
                                                />
                                            )}
                                        </FieldNotice>
                                        {fieldErrorText({ errors: field.state.meta.errors }) && (
                                            <p className="mt-1 text-destructive text-xs">
                                                {fieldErrorText({
                                                    errors: field.state.meta.errors
                                                })}
                                            </p>
                                        )}
                                        <p className="mt-1 text-muted-foreground text-xs">
                                            {t(
                                                'admin-billing.exchangeRates.manualOverrideDialog.fields.inverseRateHint'
                                            )}{' '}
                                            {inverseRate}
                                        </p>
                                    </div>
                                )}
                            </form.Field>

                            <form.Field name="rateType">
                                {(field) => (
                                    <div>
                                        <Label htmlFor="rateType">
                                            {t(
                                                'admin-billing.exchangeRates.manualOverrideDialog.fields.rateType'
                                            )}{' '}
                                            <span className="text-destructive">*</span>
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
                                                        id="rateType"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                )}
                                            </FieldNotice>
                                            <SelectContent>
                                                <SelectItem value="oficial">
                                                    {t(
                                                        'admin-billing.exchangeRates.rateTypes.oficial'
                                                    )}
                                                </SelectItem>
                                                <SelectItem value="blue">
                                                    {t(
                                                        'admin-billing.exchangeRates.rateTypes.blue'
                                                    )}
                                                </SelectItem>
                                                <SelectItem value="mep">
                                                    {t('admin-billing.exchangeRates.rateTypes.mep')}
                                                </SelectItem>
                                                <SelectItem value="ccl">
                                                    {t('admin-billing.exchangeRates.rateTypes.ccl')}
                                                </SelectItem>
                                                <SelectItem value="tarjeta">
                                                    {t(
                                                        'admin-billing.exchangeRates.rateTypes.tarjeta'
                                                    )}
                                                </SelectItem>
                                                <SelectItem value="standard">
                                                    {t(
                                                        'admin-billing.exchangeRates.rateTypes.standard'
                                                    )}
                                                </SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                )}
                            </form.Field>
                        </div>

                        <form.Field name="expiresAt">
                            {(field) => (
                                <div>
                                    <Label htmlFor="expiresAt">
                                        {t(
                                            'admin-billing.exchangeRates.manualOverrideDialog.fields.expiresAt'
                                        )}
                                    </Label>
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Input
                                                {...props}
                                                id="expiresAt"
                                                type="datetime-local"
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                            />
                                        )}
                                    </FieldNotice>
                                    <p className="mt-1 text-muted-foreground text-xs">
                                        {t(
                                            'admin-billing.exchangeRates.manualOverrideDialog.fields.expiresAtHint'
                                        )}
                                    </p>
                                </div>
                            )}
                        </form.Field>
                    </div>

                    <SubmitNotice {...noticeProps} />
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                            disabled={saving || isSubmitting}
                        >
                            {t('admin-billing.exchangeRates.manualOverrideDialog.cancelButton')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={saving || isSubmitting}
                        >
                            {isSubmitting && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                            {t('admin-billing.exchangeRates.manualOverrideDialog.createButton')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
