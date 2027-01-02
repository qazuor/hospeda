import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum, ProviderWatchAuthorizeInputSchema } from '@repo/schemas';
import { useState } from 'react';
import { z } from 'zod';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { formatMinorUnits } from '@/lib/format-helpers';
import { FieldNotice, SubmitNotice, useAppForm, useFormValues } from '@/lib/forms';
import {
    useAuthorizeProviderWatch,
    useProviderWatchAccount,
    useProviderWatchAuthorizationPreview
} from '../hooks';

/** Month of an instant on the market clock (`YYYY-MM`), the one the battery compares with. */
function currentMarketMonth(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit'
    }).formatToParts(new Date());
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    return `${year}-${month}`;
}

/** ARS text for an amount in centavos, for display only. */
function formatArs(minor: number): string {
    return formatMinorUnits({ amountMinor: minor, currency: 'ARS' });
}

type FormValues = { month: string; maxChargeMinor: string };
type Translate = (
    key: keyof typeof es.settings.providerWatchAuthorization,
    values?: Readonly<Record<string, string>>
) => string;
type Pending = { month: string; maxChargeMinor: number };

/**
 * The month field and the amount, which is NOT typed: it is the exact sum of the money-moving
 * measurements the API computed, shown read-only for the owner to confirm. Validated with the shared
 * schema on submit.
 */
function AuthorizationForm(props: {
    readonly stored: { readonly month: string; readonly maxChargeMinor: number } | null;
    readonly expectedMinor: number;
    readonly disabled: boolean;
    readonly translate: Translate;
    readonly confirmedAccountId: string;
    readonly onValid: (value: Pending) => void;
}) {
    const { stored, expectedMinor, disabled, translate, confirmedAccountId, onValid } = props;
    const defaultValues: FormValues = {
        month: stored?.month ?? currentMarketMonth(),
        maxChargeMinor: String(expectedMinor)
    };
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .object({ month: z.string().trim(), maxChargeMinor: z.string() })
            .transform(({ month }) => ({
                month,
                maxChargeMinor: expectedMinor,
                confirmedAccountId
            }))
            .pipe(ProviderWatchAuthorizeInputSchema),
        defaultValues,
        resetOnSuccess: false,
        onSave: ({ month, maxChargeMinor }) => onValid({ month, maxChargeMinor })
    });
    const values = useFormValues({ form });
    return (
        <form
            className="space-y-3"
            {...formProps}
        >
            <form.Field name="month">
                {(field) => (
                    <div className="space-y-1.5">
                        <Label htmlFor="provider-watch-month">{translate('monthLabel')}</Label>
                        <FieldNotice
                            name={field.name}
                            errors={errors}
                        >
                            {(props) => (
                                <Input
                                    {...props}
                                    id="provider-watch-month"
                                    data-testid="provider-watch-month"
                                    value={field.state.value}
                                    disabled={disabled}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                    onBlur={field.handleBlur}
                                />
                            )}
                        </FieldNotice>
                    </div>
                )}
            </form.Field>
            <div className="space-y-1.5">
                <Label htmlFor="provider-watch-max-charge">{translate('maxChargeLabel')}</Label>
                <FieldNotice
                    name="maxChargeMinor"
                    errors={errors}
                >
                    {(props) => (
                        <Input
                            {...props}
                            id="provider-watch-max-charge"
                            data-testid="provider-watch-max-charge"
                            inputMode="numeric"
                            value={String(values.maxChargeMinor ?? '')}
                            readOnly
                            disabled={disabled}
                        />
                    )}
                </FieldNotice>
                <p className="text-muted-foreground text-xs">{translate('maxChargeHint')}</p>
            </div>
            <SubmitNotice {...noticeProps} />
            <Button
                type="submit"
                variant="outline"
                data-testid="provider-watch-save"
                disabled={disabled || isSubmitting}
            >
                {translate('save')}
            </Button>
        </form>
    );
}

/**
 * Shows and sets the one-run authorization of the provider watch battery (HOS-1512): the month its
 * production run is allowed in, the amount for the run (EXACTLY the sum of the money-moving
 * measurements, computed by the API and shown for the owner to confirm, never typed), and the
 * provider account the owner CONFIRMS (read by the API, never typed). It shows whether the authorization was consumed and by
 * which run. Writing needs `BILLING_PROVIDER_WATCH_MANAGE`, held only by SUPER_ADMIN.
 */
export function ProviderWatchAuthorizationCard() {
    const { locale } = useTranslations();
    const permissions = useUserPermissions();
    const canWrite = permissions.includes(PermissionEnum.BILLING_PROVIDER_WATCH_MANAGE);
    const query = usePlatformSetting({ key: 'billing.providerWatchAuthorization' });
    const account = useProviderWatchAccount({ enabled: canWrite });
    const preview = useProviderWatchAuthorizationPreview({ enabled: canWrite });
    const mutation = useAuthorizeProviderWatch();
    const [pending, setPending] = useState<Pending | null>(null);
    const copy = es.settings.providerWatchAuthorization;
    const translate: Translate = (key, values = {}) =>
        Object.entries(values).reduce(
            (text, [name, value]) => text.replaceAll(`{${name}}`, value),
            copy[key]
        );
    const {
        formProps: confirmationProps,
        noticeProps: confirmationNotice,
        isSubmitting: confirming,
        clearNotice: clearConfirmationNotice
    } = useAppForm({
        schema: z
            .object({})
            .transform(
                (): z.input<typeof ProviderWatchAuthorizeInputSchema> => ({
                    month: pending?.month ?? '',
                    maxChargeMinor: pending?.maxChargeMinor ?? 0,
                    confirmedAccountId: account.data?.id ?? ''
                })
            )
            .pipe(ProviderWatchAuthorizeInputSchema),
        defaultValues: {},
        onSave: async (body) => {
            setPending(null);
            await mutation.mutateAsync(body);
        },
        onSaveError: () => translate('saveError')
    });

    const stored = query.data?.row?.value ?? null;
    const month = currentMarketMonth();
    const consumedBy = stored?.consumedByRunId;
    const status =
        stored === null
            ? translate('statusNone')
            : consumedBy
              ? translate('statusConsumed', { runId: consumedBy })
              : stored.month === month
                ? stored.maxChargeMinor === 0
                    ? // Owner decision on B1 (2026-11-19): 0 is never consumed, it covers a run a day.
                      translate('statusDaily', {
                          month: stored.month,
                          count: String(stored.runIds?.length ?? 0)
                      })
                    : translate('statusActive', { month: stored.month })
                : translate('statusStale', { month: stored.month });
    const usable = stored !== null && !consumedBy && stored.month === month;
    const accountLabel = account.data
        ? translate('accountValue', {
              nickname: account.data.nickname ?? '-',
              id: account.data.id
          })
        : '';
    const storedAccount = stored?.accountId
        ? translate('accountValue', {
              nickname: stored.accountNickname ?? '-',
              id: stored.accountId
          })
        : null;

    return (
        <Card data-testid="provider-watch-authorization-card">
            <CardHeader>
                <CardTitle>{translate('title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <p className="text-muted-foreground text-sm">{translate('description')}</p>
                <div className="flex items-center gap-2">
                    <Badge
                        variant={usable ? 'default' : 'destructive'}
                        data-testid="provider-watch-authorization-status"
                    >
                        {status}
                    </Badge>
                </div>
                {stored && (
                    <div
                        className="space-y-1 text-sm"
                        data-testid="provider-watch-authorization-current"
                    >
                        <p>
                            {translate('currentValue', {
                                amount: formatArs(stored.maxChargeMinor),
                                minor: String(stored.maxChargeMinor)
                            })}
                        </p>
                        {storedAccount && (
                            <p>{translate('currentAccount', { account: storedAccount })}</p>
                        )}
                        {stored.consumedAt && (
                            <p data-testid="provider-watch-authorization-consumed">
                                {translate('consumedAt', {
                                    date: new Date(stored.consumedAt).toLocaleString(locale, {
                                        hourCycle: 'h23'
                                    })
                                })}
                            </p>
                        )}
                    </div>
                )}
                <p className="text-muted-foreground text-sm">{translate('hint')}</p>
                {!canWrite && (
                    <p className="text-muted-foreground text-sm">
                        {translate('noWritePermission')}
                    </p>
                )}
                {canWrite && (
                    <div className="space-y-1 text-sm">
                        <p className="font-medium">{translate('accountTitle')}</p>
                        {account.isLoading && <p>{translate('accountLoading')}</p>}
                        {account.isError && (
                            <p
                                className="text-destructive"
                                role="alert"
                                data-testid="provider-watch-account-error"
                            >
                                {translate('accountError')}
                            </p>
                        )}
                        {account.data && <p data-testid="provider-watch-account">{accountLabel}</p>}
                    </div>
                )}
                {canWrite && (
                    <div className="space-y-1 text-sm">
                        <p className="font-medium">{translate('expectedTitle')}</p>
                        {preview.isError && (
                            <p
                                className="text-destructive"
                                role="alert"
                                data-testid="provider-watch-preview-error"
                            >
                                {translate('previewError')}
                            </p>
                        )}
                        {preview.data && preview.data.measurements.length > 0 && (
                            <p data-testid="provider-watch-expected">
                                {translate('expectedValue', {
                                    amount: formatArs(preview.data.expectedMaxChargeMinor),
                                    minor: String(preview.data.expectedMaxChargeMinor),
                                    count: String(preview.data.measurements.length),
                                    ids: preview.data.measurements
                                        .map((measurement) => measurement.id)
                                        .join(', ')
                                })}
                            </p>
                        )}
                        {preview.data && preview.data.measurements.length === 0 && (
                            <p
                                className="text-muted-foreground"
                                data-testid="provider-watch-no-money"
                            >
                                {translate('noMoneyCatalog')}
                            </p>
                        )}
                    </div>
                )}
                <SubmitNotice {...confirmationNotice} />
                {!query.isLoading && (
                    <AuthorizationForm
                        key={preview.data?.expectedMaxChargeMinor ?? 'pending'}
                        stored={stored}
                        expectedMinor={preview.data?.expectedMaxChargeMinor ?? 0}
                        disabled={
                            !canWrite ||
                            !account.data ||
                            !preview.data ||
                            mutation.isPending ||
                            confirming
                        }
                        translate={translate}
                        confirmedAccountId={account.data?.id ?? ''}
                        onValid={(value) => {
                            clearConfirmationNotice();
                            setPending(value);
                        }}
                    />
                )}
                <AlertDialog
                    open={pending !== null}
                    onOpenChange={(open) => {
                        if (!open) setPending(null);
                    }}
                >
                    <AlertDialogContent data-testid="provider-watch-confirm">
                        <form
                            {...confirmationProps}
                            className="space-y-4"
                        >
                            <AlertDialogHeader>
                                <AlertDialogTitle>
                                    {translate(
                                        preview.data?.measurements.length === 0
                                            ? 'confirmTitleDaily'
                                            : 'confirmTitle'
                                    )}
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                    {pending
                                        ? translate(
                                              // No money-moving measurement, never "the sum is 0" (HOS-1512).
                                              preview.data?.measurements.length === 0
                                                  ? 'confirmSaveReadOnly'
                                                  : 'confirmSave',
                                              {
                                                  month: pending.month,
                                                  account: accountLabel,
                                                  amount: formatArs(pending.maxChargeMinor)
                                              }
                                          )
                                        : ''}
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel type="button">
                                    {translate('cancel')}
                                </AlertDialogCancel>
                                <Button
                                    type="submit"
                                    disabled={confirming || mutation.isPending || !account.data}
                                >
                                    {translate('save')}
                                </Button>
                            </AlertDialogFooter>
                        </form>
                    </AlertDialogContent>
                </AlertDialog>
            </CardContent>
        </Card>
    );
}
