import type { NewsletterScheduleRunHistory } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useScheduleRuns, useScheduleVersions } from '@/hooks/newsletter/use-newsletter-schedules';
import { useTranslations } from '@/hooks/use-translations';
import { RunStatus } from './ScheduleDiagnostics';
import { scheduleErrorMessage, scheduleKey, slotLabel } from './schedule-ui';

/** Previous/next navigation for server-paginated lists. */
export function SchedulePagination({
    page,
    totalPages,
    change
}: Readonly<{ page: number; totalPages: number; change: (page: number) => void }>) {
    const { t } = useTranslations();
    if (totalPages <= 1 && page === 1) return null;
    return (
        <nav
            aria-label={t(`${scheduleKey}.pagination`)}
            className="flex items-center gap-3"
        >
            <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => change(page - 1)}
            >
                {t(`${scheduleKey}.previous`)}
            </Button>
            <span>
                {page} / {Math.max(totalPages, 1)}
            </span>
            <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => change(page + 1)}
            >
                {t(`${scheduleKey}.next`)}
            </Button>
        </nav>
    );
}

function RunRow({ run }: Readonly<{ run: NewsletterScheduleRunHistory }>) {
    const { t, locale } = useTranslations();
    return (
        <tr className="border-t [&>td]:p-3">
            <td>
                <Link
                    className="text-primary underline"
                    to="/comunicacion/newsletter/recurrentes/$scheduleId/runs/$runId"
                    params={{ scheduleId: run.scheduleId, runId: run.id }}
                >
                    {slotLabel({ instant: run.slotAt, locale })}
                </Link>
            </td>
            <td>
                <RunStatus status={run.status} />
            </td>
            <td>{run.isLate ? t(`${scheduleKey}.late`) : '—'}</td>
            <td>{run.versionNumber}</td>
            <td>{run.warnings.length}</td>
        </tr>
    );
}

/** Paginated sent/attempted runs and immutable versions. */
export function ScheduleHistory({
    scheduleId,
    currentVersionId
}: Readonly<{ scheduleId: string; currentVersionId: string | null }>) {
    const { t, locale } = useTranslations();
    const [runsPage, setRunsPage] = useState(1);
    const [versionsPage, setVersionsPage] = useState(1);
    const runs = useScheduleRuns({ scheduleId, page: runsPage, pageSize: 20 });
    const versions = useScheduleVersions({ scheduleId, page: versionsPage, pageSize: 20 });
    return (
        <div className="space-y-6">
            <section className="space-y-3">
                <h2 className="font-semibold">{t(`${scheduleKey}.runs`)}</h2>
                {runs.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
                {runs.isError && (
                    <p role="alert">{scheduleErrorMessage({ error: runs.error, t })}</p>
                )}
                {runs.data && (
                    <>
                        {runs.data.items.length === 0 ? (
                            <p>{t(`${scheduleKey}.noRuns`)}</p>
                        ) : (
                            <div className="overflow-auto rounded-md border">
                                <table className="w-full text-left text-sm">
                                    <thead className="bg-muted [&_th]:p-3">
                                        <tr>
                                            {(
                                                [
                                                    'slot',
                                                    'stateLabel',
                                                    'lateLabel',
                                                    'versionLabel',
                                                    'warnings'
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
                                        {runs.data.items.map((run) => (
                                            <RunRow
                                                key={run.id}
                                                run={run}
                                            />
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        <SchedulePagination
                            page={runsPage}
                            totalPages={runs.data.pagination.totalPages}
                            change={setRunsPage}
                        />
                    </>
                )}
            </section>
            <section className="space-y-3">
                <h2 className="font-semibold">{t(`${scheduleKey}.versions`)}</h2>
                {versions.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
                {versions.isError && (
                    <p role="alert">{scheduleErrorMessage({ error: versions.error, t })}</p>
                )}
                {versions.data && (
                    <>
                        <ol className="divide-y rounded-md border">
                            {versions.data.items.map((version) => (
                                <li
                                    key={version.id}
                                    className="flex flex-wrap gap-3 p-3 text-sm"
                                >
                                    <span className="font-medium">
                                        {t(`${scheduleKey}.version`, {
                                            number: version.versionNumber
                                        })}
                                    </span>
                                    <span>{slotLabel({ instant: version.createdAt, locale })}</span>
                                    {version.id === currentVersionId && (
                                        <span>{t(`${scheduleKey}.current`)}</span>
                                    )}
                                </li>
                            ))}
                        </ol>
                        <SchedulePagination
                            page={versionsPage}
                            totalPages={versions.data.pagination.totalPages}
                            change={setVersionsPage}
                        />
                    </>
                )}
            </section>
        </div>
    );
}
