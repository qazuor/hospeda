import es from '@repo/i18n/locales/es/admin-pages.json';
import {
    DEFAULT_PUBLIC_STATS_RANGE,
    PermissionEnum,
    PUBLIC_STAT_METRIC_KEYS,
    PUBLIC_STATS_RANGES,
    PublicStatsConfigValueSchema,
    type PublicStatsRange
} from '@repo/schemas';
import { useSelector } from '@tanstack/react-form';
import { type FormEvent, useState } from 'react';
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
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useDebounce } from '@/hooks/use-debounce';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { parseApiValidationErrors } from '@/lib/errors';
import { checkPayload, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import {
    configToFormValues,
    exactValueOf,
    formValuesToConfig,
    isSnapshotStale,
    type PublicStatsFormValues
} from '../public-stats-config-form';
import { usePublicStatsLatest, usePublicStatsPreview } from '../use-public-stats';
import { PublicStatsPreview } from './PublicStatsPreview';

/**
 * Admin control of the public stats page (HOS-3217 §6.8): which metrics are
 * published, their minimum, the two global switches, a preview of the result and
 * the date of the latest snapshot. Renders nothing without
 * `ANALYTICS_TRACKING_MODE_MANAGE`.
 */
export function PublicStatsAdminPage() {
    const permissions = useUserPermissions();
    if (!permissions.includes(PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE)) return null;
    return <PublicStatsAdminBody />;
}

function PublicStatsAdminBody() {
    const copy = es.publicStats;
    const setting = usePlatformSetting({ key: 'analytics.publicStats' });
    const mutation = useUpdatePlatformSetting({ key: 'analytics.publicStats' });
    const [range, setRange] = useState<PublicStatsRange>(DEFAULT_PUBLIC_STATS_RANGE);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [saved, setSaved] = useState(false);
    const latest = usePublicStatsLatest({ range });

    if (setting.isLoading) return <p data-testid="public-stats-loading">…</p>;
    if (setting.isError) {
        return (
            <div
                className="flex items-center gap-3"
                role="alert"
            >
                <p className="text-destructive text-sm">{copy.readError}</p>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void setting.refetch()}
                >
                    {copy.retry}
                </Button>
            </div>
        );
    }

    const initial = configToFormValues({ config: setting.data?.row?.value ?? null });
    return (
        <PublicStatsForm
            // A saved row replaces the form baseline.
            key={setting.data?.row?.updatedAt ?? 'none'}
            initial={initial}
            copy={copy}
            locale="es"
            range={range}
            onRange={setRange}
            latest={latest.data}
            dialogOpen={dialogOpen}
            setDialogOpen={(open) => {
                // A reopened confirmation must not show the failure of the previous attempt.
                if (open) mutation.reset();
                setDialogOpen(open);
            }}
            saved={saved}
            isSaving={mutation.isPending}
            onSaveStart={() => setSaved(false)}
            onSave={async (config) => {
                await mutation.mutateAsync(config);
                setSaved(true);
                setDialogOpen(false);
            }}
        />
    );
}

interface PublicStatsFormProps {
    readonly initial: PublicStatsFormValues;
    readonly copy: (typeof es)['publicStats'];
    readonly locale: 'es' | 'en' | 'pt';
    readonly range: PublicStatsRange;
    readonly onRange: (range: PublicStatsRange) => void;
    readonly latest: ReturnType<typeof usePublicStatsLatest>['data'];
    readonly dialogOpen: boolean;
    readonly setDialogOpen: (open: boolean) => void;
    readonly saved: boolean;
    readonly isSaving: boolean;
    readonly onSaveStart: () => void;
    readonly onSave: (config: NonNullable<ReturnType<typeof okConfig>>) => Promise<void>;
}

function okConfig(values: PublicStatsFormValues) {
    const result = formValuesToConfig({ values });
    return result.ok ? result.config : null;
}

function PublicStatsForm(props: PublicStatsFormProps) {
    const { copy, locale, range, latest } = props;
    const { t } = useTranslations();
    const translate = t as (key: string, params?: Record<string, unknown>) => string;
    const { form, formProps, noticeProps, errors, clearNotice } = useAppForm({
        schema: z
            .custom<PublicStatsFormValues>()
            .superRefine(
                checkPayload({
                    schema: PublicStatsConfigValueSchema,
                    t: translate,
                    message: copy.invalid
                })
            )
            .transform((value) => PublicStatsConfigValueSchema.parse(value)),
        defaultValues: props.initial,
        resetOnSuccess: false,
        onSave: props.onSave,
        onSaveError: ({ error }) => {
            // Field errors are shown on the page: leave the confirmation to reach them.
            const fields = parseApiValidationErrors({
                error: (error as { readonly body?: unknown }).body,
                t: translate,
                untranslatedMessage: copy.invalid
            });
            if (Object.keys(fields).length > 0) props.setDialogOpen(false);
            return refusalOr({ error, t, fallback: copy.saveError });
        }
    });
    // `PublicStatsFormValues` is an interface: the generic reader types values as a record.
    const values = useSelector(form.store, (state) => state.values);
    // An invalid draft is reported right away; only a valid one asks for confirmation.
    const requestSave = (event: Pick<FormEvent, 'preventDefault' | 'stopPropagation'>) => {
        event.preventDefault();
        if (okConfig(form.state.values)) {
            clearNotice();
            props.setDialogOpen(true);
        } else void formProps.onSubmit(event);
    };
    const debounced = useDebounce(values, 300);
    const previewConfig = okConfig(debounced);
    const preview = usePublicStatsPreview({ range, config: previewConfig });
    const stale = isSnapshotStale({ snapshotDate: latest?.snapshotDate ?? null, now: new Date() });
    const snapshotDate = latest?.snapshotDate ?? null;

    return (
        <form
            className="space-y-6"
            data-testid="public-stats-form"
            {...formProps}
            onSubmit={requestSave}
        >
            <p className="text-muted-foreground text-sm">{copy.description}</p>
            <p
                className="text-sm"
                data-testid="public-stats-last-snapshot"
            >
                {latest === undefined
                    ? ''
                    : snapshotDate === null
                      ? copy.noSnapshot
                      : copy.lastSnapshot.replace(
                            '{{date}}',
                            new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
                                new Date(`${snapshotDate}T12:00:00`)
                            )
                        )}
            </p>
            {stale && (
                <p
                    className="text-destructive text-sm"
                    role="alert"
                    data-testid="public-stats-stale"
                >
                    {copy.stale}
                </p>
            )}
            <div className="space-y-2">
                <Label htmlFor="public-stats-range">{copy.rangeLabel}</Label>
                <select
                    id="public-stats-range"
                    className="block h-9 rounded-md border bg-background px-2 text-sm"
                    value={range}
                    onChange={(event) => props.onRange(event.target.value as PublicStatsRange)}
                >
                    {PUBLIC_STATS_RANGES.map((key) => (
                        <option
                            key={key}
                            value={key}
                        >
                            {copy.ranges[key]}
                        </option>
                    ))}
                </select>
            </div>
            <Card>
                <CardHeader>
                    <CardTitle>{copy.metricsTitle}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr>
                                <th>{copy.colMetric}</th>
                                <th>{copy.colExact}</th>
                                <th>{copy.colVisible}</th>
                                <th>{copy.colMinimum}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {PUBLIC_STAT_METRIC_KEYS.map((key) => {
                                const exact = exactValueOf({ snapshot: latest, key });
                                return (
                                    <tr
                                        key={key}
                                        data-testid={`public-stats-row-${key}`}
                                    >
                                        <td>{copy.metrics[key]}</td>
                                        <td data-testid={`public-stats-exact-${key}`}>
                                            {exact === null
                                                ? copy.noValue
                                                : new Intl.NumberFormat(locale).format(exact)}
                                        </td>
                                        <td>
                                            <form.Field name={`metrics.${key}.visible`}>
                                                {(field) => (
                                                    <Switch
                                                        name={field.name}
                                                        aria-invalid={Boolean(errors[field.name])}
                                                        data-testid={`public-stats-visible-${key}`}
                                                        aria-label={`${copy.colVisible}: ${copy.metrics[key]}`}
                                                        checked={field.state.value}
                                                        onCheckedChange={field.handleChange}
                                                    />
                                                )}
                                            </form.Field>
                                        </td>
                                        <td>
                                            <form.Field name={`metrics.${key}.minimum`}>
                                                {(field) => (
                                                    <Input
                                                        name={field.name}
                                                        aria-invalid={Boolean(errors[field.name])}
                                                        aria-describedby={
                                                            errors[field.name]
                                                                ? `${field.name}-error`
                                                                : undefined
                                                        }
                                                        type="number"
                                                        min={0}
                                                        step={1}
                                                        className="w-28"
                                                        data-testid={`public-stats-minimum-${key}`}
                                                        aria-label={`${copy.colMinimum}: ${copy.metrics[key]}`}
                                                        value={field.state.value}
                                                        onChange={(event) =>
                                                            field.handleChange(
                                                                Math.max(
                                                                    0,
                                                                    Math.trunc(
                                                                        Number(event.target.value)
                                                                    ) || 0
                                                                )
                                                            )
                                                        }
                                                    />
                                                )}
                                            </form.Field>
                                            {errors[`metrics.${key}.minimum`] && (
                                                <span
                                                    id={`metrics.${key}.minimum-error`}
                                                    aria-hidden="true"
                                                    className="block text-destructive text-xs"
                                                >
                                                    {errors[`metrics.${key}.minimum`]}
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                    <p className="text-muted-foreground text-sm">{copy.unconfiguredNote}</p>
                    <form.Field name="hideBelowMinimum">
                        {(field) => (
                            <div className="flex items-start gap-3">
                                <Switch
                                    id="public-stats-hide-below"
                                    data-testid="public-stats-hide-below"
                                    name="hideBelowMinimum"
                                    aria-invalid={Boolean(errors.hideBelowMinimum)}
                                    checked={field.state.value}
                                    onCheckedChange={field.handleChange}
                                />
                                <div>
                                    <Label htmlFor="public-stats-hide-below">
                                        {copy.hideBelowMinimum}
                                    </Label>
                                    <p className="text-muted-foreground text-sm">
                                        {copy.hideBelowMinimumHelp}
                                    </p>
                                </div>
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="roundValues">
                        {(field) => (
                            <div className="flex items-start gap-3">
                                <Switch
                                    id="public-stats-round"
                                    data-testid="public-stats-round"
                                    name="roundValues"
                                    aria-invalid={Boolean(errors.roundValues)}
                                    checked={field.state.value}
                                    onCheckedChange={field.handleChange}
                                />
                                <div>
                                    <Label htmlFor="public-stats-round">{copy.roundValues}</Label>
                                    <p className="text-muted-foreground text-sm">
                                        {copy.roundValuesHelp}
                                    </p>
                                </div>
                            </div>
                        )}
                    </form.Field>
                </CardContent>
            </Card>
            <PublicStatsPreview
                view={preview.data}
                isLoading={preview.isLoading}
                isError={preview.isError}
                copy={copy}
                locale={locale}
            />
            {!props.dialogOpen && <SubmitNotice {...noticeProps} />}
            {props.saved && (
                <p
                    className="text-sm"
                    role="status"
                    data-testid="public-stats-saved"
                >
                    {copy.saveSuccess}
                </p>
            )}
            <div className="flex gap-2">
                <Button
                    type="submit"
                    // Kept on purpose: in jsdom the click on a submit button does not reach
                    // the form's onSubmit here (the test of the save flow then never sees
                    // the dialog). Enter in a field still goes through the form's onSubmit,
                    // which has its own test; both paths only open the confirmation.
                    onClick={requestSave}
                    data-testid="public-stats-save"
                    disabled={props.isSaving}
                >
                    {props.isSaving ? copy.saving : copy.save}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                        clearNotice();
                        form.reset();
                    }}
                >
                    {copy.reset}
                </Button>
            </div>
            <AlertDialog
                open={props.dialogOpen}
                onOpenChange={(open) => {
                    if (!props.isSaving) props.setDialogOpen(open);
                }}
            >
                <AlertDialogContent data-testid="public-stats-confirm">
                    <AlertDialogHeader>
                        <AlertDialogTitle>{copy.confirmTitle}</AlertDialogTitle>
                        <AlertDialogDescription>{copy.confirmBody}</AlertDialogDescription>
                    </AlertDialogHeader>
                    {noticeProps.message && (
                        <div data-testid="public-stats-save-error">
                            <SubmitNotice {...noticeProps} />
                        </div>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={props.isSaving}>
                            {copy.cancel}
                        </AlertDialogCancel>
                        <Button
                            type="button"
                            disabled={props.isSaving}
                            onClick={(event) => {
                                props.onSaveStart();
                                void formProps.onSubmit(event);
                            }}
                        >
                            {copy.confirm}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </form>
    );
}
