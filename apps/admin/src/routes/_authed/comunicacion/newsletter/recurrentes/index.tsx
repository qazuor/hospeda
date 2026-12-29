import { NewsletterIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useNewsletterSchedules } from '@/hooks/newsletter/use-newsletter-schedules';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { SchedulePagination } from './-components/ScheduleHistory';
import { scheduleErrorMessage, scheduleKey, slotLabel } from './-components/schedule-ui';

/** Recurring newsletter templates list. */
export const Route = createFileRoute('/_authed/comunicacion/newsletter/recurrentes/')({
    component: SchedulesRoute
});

function SchedulesRoute() {
    return (
        <RoutePermissionGuard permissions={[PermissionEnum.NEWSLETTER_SCHEDULE_VIEW]}>
            <SchedulesPage />
        </RoutePermissionGuard>
    );
}

function SchedulesPage() {
    const { t, locale } = useTranslations();
    const canWrite = useHasPermission(PermissionEnum.NEWSLETTER_SCHEDULE_WRITE);
    const [page, setPage] = useState(1);
    const result = useNewsletterSchedules({ page, pageSize: 25 });
    return (
        <main className="space-y-5 p-6">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="flex items-center gap-2 font-bold text-2xl">
                    <NewsletterIcon aria-hidden="true" />
                    {t(`${scheduleKey}.title`)}
                </h1>
                {canWrite && (
                    <Button asChild>
                        <Link to="/comunicacion/newsletter/recurrentes/new">
                            {t(`${scheduleKey}.new`)}
                        </Link>
                    </Button>
                )}
            </header>
            {result.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
            {result.isError && (
                <p role="alert">{scheduleErrorMessage({ error: result.error, t })}</p>
            )}
            {result.data && (
                <>
                    {result.data.items.length === 0 ? (
                        <p>{t(`${scheduleKey}.empty`)}</p>
                    ) : (
                        <div className="overflow-auto rounded-md border">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-muted [&_th]:p-3">
                                    <tr>
                                        {(
                                            [
                                                'name',
                                                'stateLabel',
                                                'frequencyLabel',
                                                'nextSlot',
                                                'editionsSent'
                                            ] as const
                                        ).map((key) => (
                                            <th
                                                scope="col"
                                                key={key}
                                            >
                                                {t(`${scheduleKey}.${key}`)}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {result.data.items.map((schedule) => (
                                        <tr
                                            className="border-t [&>td]:p-3"
                                            key={schedule.id}
                                        >
                                            <td>
                                                <Link
                                                    className="text-primary underline"
                                                    to="/comunicacion/newsletter/recurrentes/$scheduleId"
                                                    params={{ scheduleId: schedule.id }}
                                                >
                                                    {schedule.name}
                                                </Link>
                                            </td>
                                            <td>
                                                <Badge variant="secondary">
                                                    {t(`${scheduleKey}.state.${schedule.state}`)}
                                                </Badge>
                                            </td>
                                            <td>
                                                {t(
                                                    `${scheduleKey}.frequency.${schedule.frequency}`
                                                )}
                                            </td>
                                            <td>
                                                {slotLabel({
                                                    instant: schedule.nextSlotAt,
                                                    locale
                                                })}
                                            </td>
                                            <td>{schedule.editionsSent}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <SchedulePagination
                        page={page}
                        totalPages={result.data.pagination.totalPages}
                        change={setPage}
                    />
                </>
            )}
        </main>
    );
}
