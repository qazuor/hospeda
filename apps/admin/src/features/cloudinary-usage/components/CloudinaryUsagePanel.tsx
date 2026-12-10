/**
 * CloudinaryUsagePanel — current Cloudinary credit usage and alert state (HOS-2952).
 *
 * Shows what the `cloudinary-usage-watch` cron last measured: credits used / limit,
 * percentage against the alert threshold, when it was checked, when the last alert
 * email went out, and the latest run when it failed after the reading.
 *
 * @module features/cloudinary-usage/components/CloudinaryUsagePanel
 */

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { useCloudinaryUsageQuery } from '../hooks';
import type { CloudinaryUsageStatus } from '../types';

/** Formats a percentage with two decimals. */
function formatPercent(value: number): string {
    return `${value.toFixed(2)} %`;
}

/** One label/value row of the details list. */
function DetailRow({ label, value }: { readonly label: string; readonly value: string }) {
    return (
        <div className="flex justify-between gap-4 border-b py-2 last:border-b-0">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="text-right font-medium text-sm tabular-nums">{value}</dd>
        </div>
    );
}

/** Badge of the alert state. */
function AlertStateBadge({ state }: { readonly state: CloudinaryUsageStatus['alertState'] }) {
    const { t } = useTranslations();
    const variant = state === 'alert' ? 'destructive' : state === 'ok' ? 'success' : 'secondary';
    return (
        <Badge
            variant={variant}
            data-testid="cloudinary-alert-state"
        >
            {t(`admin-pages.cloudinaryUsage.alertState.${state}`)}
        </Badge>
    );
}

/**
 * Renders the status payload. Exported for tests; the page uses {@link CloudinaryUsagePanel}.
 *
 * @param props.status - Payload of the admin Cloudinary usage endpoint.
 */
export function CloudinaryUsageView({ status }: { readonly status: CloudinaryUsageStatus }) {
    const { t } = useTranslations();
    const { reading, lastRun } = status;
    // `partial` means the reading was taken but the alert email did not go out to every
    // recipient; only `failed`/`timeout` mean the reading itself is stale.
    const lastRunFailed =
        lastRun !== null && (lastRun.status === 'failed' || lastRun.status === 'timeout');
    const lastRunEmailNotDelivered = lastRun !== null && lastRun.status === 'partial';

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="space-y-1">
                    <CardTitle>{t('admin-pages.cloudinaryUsage.cardTitle')}</CardTitle>
                    <CardDescription>
                        {t('admin-pages.cloudinaryUsage.threshold', {
                            threshold: String(status.thresholdPercent)
                        })}
                    </CardDescription>
                </div>
                <AlertStateBadge state={status.alertState} />
            </CardHeader>
            <CardContent className="space-y-4">
                {reading ? (
                    <div className="space-y-2">
                        <div className="flex items-baseline justify-between">
                            <p
                                className="font-bold text-3xl tabular-nums"
                                data-testid="cloudinary-used-percent"
                            >
                                {formatPercent(reading.usedPercent)}
                            </p>
                            <p className="text-muted-foreground text-sm tabular-nums">
                                {t('admin-pages.cloudinaryUsage.credits', {
                                    used: String(reading.creditsUsed),
                                    limit: String(reading.creditsLimit)
                                })}
                            </p>
                        </div>
                        <Progress
                            value={Math.min(reading.usedPercent, 100)}
                            aria-label={t('admin-pages.cloudinaryUsage.cardTitle')}
                        />
                    </div>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        {t('admin-pages.cloudinaryUsage.empty')}
                    </p>
                )}

                {lastRunFailed && lastRun && (
                    <div
                        role="alert"
                        className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
                    >
                        <p className="font-medium">
                            {t('admin-pages.cloudinaryUsage.lastRunFailed', {
                                at: formatDateWithTime({ date: lastRun.startedAt })
                            })}
                        </p>
                        {lastRun.errorMessage && (
                            <p className="mt-1 text-muted-foreground">{lastRun.errorMessage}</p>
                        )}
                    </div>
                )}

                {lastRunEmailNotDelivered && lastRun && (
                    <div
                        role="status"
                        data-testid="cloudinary-email-not-delivered"
                        className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm"
                    >
                        <p className="font-medium">
                            {t('admin-pages.cloudinaryUsage.emailNotDelivered', {
                                at: formatDateWithTime({ date: lastRun.startedAt })
                            })}
                        </p>
                    </div>
                )}

                <dl>
                    <DetailRow
                        label={t('admin-pages.cloudinaryUsage.checkedAt')}
                        value={formatDateWithTime({ date: status.checkedAt })}
                    />
                    <DetailRow
                        label={t('admin-pages.cloudinaryUsage.lastAlertEmailAt')}
                        value={formatDateWithTime({ date: status.lastAlertEmailAt })}
                    />
                    <DetailRow
                        label={t('admin-pages.cloudinaryUsage.plan')}
                        value={reading?.plan ?? '—'}
                    />
                    <DetailRow
                        label={t('admin-pages.cloudinaryUsage.cloudName')}
                        value={reading?.cloudName ?? '—'}
                    />
                    {status.evaluatedThresholdPercent !== null &&
                        status.evaluatedThresholdPercent !== status.thresholdPercent && (
                            <DetailRow
                                label={t('admin-pages.cloudinaryUsage.evaluatedThreshold')}
                                value={`${status.evaluatedThresholdPercent} %`}
                            />
                        )}
                </dl>
                <p className="text-muted-foreground text-xs">
                    {t('admin-pages.cloudinaryUsage.footnote')}
                </p>
            </CardContent>
        </Card>
    );
}

/**
 * Loads and renders the Cloudinary usage status.
 */
export function CloudinaryUsagePanel() {
    const { t } = useTranslations();
    const { data, isLoading, isError } = useCloudinaryUsageQuery();

    if (isLoading) {
        return (
            <Card>
                <CardContent className="space-y-3 py-6">
                    <div className="h-8 w-32 animate-pulse rounded bg-muted" />
                    <div className="h-2 w-full animate-pulse rounded bg-muted" />
                </CardContent>
            </Card>
        );
    }

    if (isError || !data) {
        return (
            <Card>
                <CardContent
                    role="alert"
                    className="py-6 text-destructive text-sm"
                >
                    {t('admin-pages.cloudinaryUsage.loadError')}
                </CardContent>
            </Card>
        );
    }

    return <CloudinaryUsageView status={data} />;
}
