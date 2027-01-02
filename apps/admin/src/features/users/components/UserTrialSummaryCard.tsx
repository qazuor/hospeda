import { formatDate } from '@repo/i18n';
import { PermissionEnum, type SubscribeDestinationVerticalSchema } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/components/ui-wrapped/Card';
import { GrantTrialDaysDialog } from '@/features/users/components/GrantTrialDaysDialog';
import type { GrantTrialDaysMode } from '@/features/users/hooks/useGrantTrialDays';
import { useUserTrialSummaries } from '@/features/users/hooks/useUserTrialSummaries';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';

/** The trial a "Dar días" dialog is open for. */
interface GrantTarget {
    readonly vertical: (typeof SubscribeDestinationVerticalSchema.options)[number];
    readonly mode: GrantTrialDaysMode;
    readonly endsAt: string;
}

/**
 * Shows per-vertical accumulated trial days to admins with inspection access,
 * and to `TRIAL_EXTEND` holders a "Dar días" action on an active trial
 * (extend) or an expired one (reopen, T9; HOS-2966).
 */
export function UserTrialSummaryCard({
    userId,
    userName
}: {
    readonly userId: string;
    /** Name of the account, shown when granting it trial days. */
    readonly userName: string;
}) {
    const { t, tPlural, locale } = useTranslations();
    const permissions = useUserPermissions();
    const canInspect = permissions.includes(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const canGrantDays = permissions.includes(PermissionEnum.TRIAL_EXTEND);
    const rows = useUserTrialSummaries({ userId, enabled: canInspect });
    const [grantTarget, setGrantTarget] = useState<GrantTarget | null>(null);
    const grantOpener =
        ({
            vertical,
            status,
            endsAt
        }: {
            readonly vertical: GrantTarget['vertical'];
            readonly status: string;
            readonly endsAt: string;
        }) =>
        () =>
            setGrantTarget({
                vertical,
                mode: status === 'TRIAL_ACTIVE' ? 'extend' : 'reopen',
                endsAt
            });

    if (!canInspect) return null;

    return (
        <Card data-testid="user-trial-summary">
            <CardHeader divider>
                <CardTitle>{t('admin-pages.access.users.trialSummary.title')}</CardTitle>
                <CardDescription>
                    {t('admin-pages.access.users.trialSummary.description')}
                </CardDescription>
            </CardHeader>
            <CardContent className="divide-y">
                {rows.map(({ vertical, data, isLoading, isError }) => {
                    const key = `admin-pages.access.users.trialSummary`;
                    // The ceiling counts granted days only: the days a reopened trial sat expired do not (HOS-2966).
                    const grantedDays =
                        data && data.summary.status !== 'NONE'
                            ? data.summary.totalDays - data.summary.origins.uncovered
                            : 0;
                    return (
                        <section
                            key={vertical}
                            data-testid={`user-trial-summary-${vertical}`}
                            className="space-y-2 py-4 first:pt-0 last:pb-0"
                        >
                            <h3 className="font-medium">{t(`${key}.vertical.${vertical}`)}</h3>
                            {isLoading ? (
                                <div
                                    aria-hidden="true"
                                    className="h-12 animate-pulse rounded-md bg-muted"
                                />
                            ) : isError || !data ? (
                                <p
                                    role="status"
                                    className="text-destructive text-sm"
                                >
                                    {t(`${key}.error`)}
                                </p>
                            ) : data.summary.status === 'NONE' ? (
                                <p className="text-sm">{t(`${key}.none`)}</p>
                            ) : data.summary.startedAt === null || data.summary.endsAt === null ? (
                                <p className="text-sm">{t(`${key}.consumedWithoutClock`)}</p>
                            ) : (
                                <div className="space-y-1 text-sm">
                                    <p>
                                        {t(`${key}.status.${data.summary.status}`)} ·{' '}
                                        {data.ceilingDays === null
                                            ? tPlural(`${key}.total`, data.summary.totalDays, {
                                                  count: data.summary.totalDays
                                              })
                                            : tPlural(`${key}.totalWithCeiling`, data.ceilingDays, {
                                                  total: grantedDays,
                                                  count: data.ceilingDays
                                              })}
                                    </p>
                                    {data.ceilingDays !== null &&
                                    grantedDays >= data.ceilingDays ? (
                                        <p
                                            role="status"
                                            className="text-destructive"
                                        >
                                            {t(`${key}.ceilingReached`)}
                                        </p>
                                    ) : null}
                                    <p>
                                        {(
                                            [
                                                ['base', data.summary.origins.base],
                                                ['promo', data.summary.origins.promo],
                                                ['support', data.summary.origins.support],
                                                ['reopen', data.summary.origins.reopen],
                                                ['uncovered', data.summary.origins.uncovered]
                                            ] as const
                                        )
                                            .filter(([, count]) => count > 0)
                                            .map(([origin, count]) =>
                                                tPlural(`${key}.origins.${origin}`, Number(count), {
                                                    count: Number(count)
                                                })
                                            )
                                            .join(', ')}
                                    </p>
                                    <p>
                                        {t(`${key}.dates`, {
                                            start: formatDate({
                                                date: data.summary.startedAt,
                                                locale
                                            }),
                                            end: formatDate({ date: data.summary.endsAt, locale })
                                        })}
                                    </p>
                                    {canGrantDays &&
                                    data.summary.endsAt !== null &&
                                    (data.summary.status === 'TRIAL_ACTIVE' ||
                                        data.summary.status === 'TRIAL_EXPIRED') ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            data-testid={`grant-trial-days-${vertical}`}
                                            onClick={grantOpener({
                                                vertical,
                                                status: data.summary.status,
                                                endsAt: data.summary.endsAt
                                            })}
                                        >
                                            {t(`${key}.grantDays.button`)}
                                        </Button>
                                    ) : null}
                                </div>
                            )}
                        </section>
                    );
                })}
            </CardContent>
            {grantTarget ? (
                <GrantTrialDaysDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setGrantTarget(null);
                    }}
                    userId={userId}
                    userName={userName}
                    vertical={grantTarget.vertical}
                    mode={grantTarget.mode}
                    currentEndsAt={grantTarget.endsAt}
                    now={new Date()}
                />
            ) : null}
        </Card>
    );
}
