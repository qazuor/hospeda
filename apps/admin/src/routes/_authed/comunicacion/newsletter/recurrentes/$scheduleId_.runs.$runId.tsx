import { EntityRefTypeSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { ResolutionReport } from '@/components/newsletter/dynamic-block/ResolutionReport';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useScheduleRun } from '@/hooks/newsletter/use-newsletter-schedules';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { RunReason, RunStatus, ScheduleWarnings } from './-components/ScheduleDiagnostics';
import { scheduleLocales } from './-components/schedule-content';
import { scheduleErrorMessage, scheduleKey, slotLabel } from './-components/schedule-ui';

/** Read-only detail for a recorded run. */
export const Route = createFileRoute(
    '/_authed/comunicacion/newsletter/recurrentes/$scheduleId_/runs/$runId'
)({
    component: RunRoute
});

function RunRoute() {
    const params = Route.useParams();
    return (
        <RoutePermissionGuard permissions={[PermissionEnum.NEWSLETTER_SCHEDULE_VIEW]}>
            <RunPage
                key={params.runId}
                {...params}
            />
        </RoutePermissionGuard>
    );
}

function RunPage({ scheduleId, runId }: Readonly<{ scheduleId: string; runId: string }>) {
    const { t, locale } = useTranslations();
    const result = useScheduleRun({ scheduleId, runId });
    const data = result.data;
    const [page, setPage] = useState(0);
    const allItems = Object.entries(data?.itemsByBlock ?? {}).flatMap(([blockKey, items]) =>
        items.map((item) => ({ blockKey, item }))
    );
    const pageSize = 100;
    const visible = allItems.slice(page * pageSize, (page + 1) * pageSize);
    const identityOf = ({ entityType, entityId }: (typeof allItems)[number]['item']) => {
        const type = EntityRefTypeSchema.safeParse(entityType.toLowerCase());
        return type.success ? { type: type.data, id: entityId } : null;
    };
    const names = useEntityRefs({
        refs: visible.map(({ item }) => identityOf(item)).filter((ref) => ref !== null)
    });
    const visibleGroups = new Map<string, typeof visible>();
    for (const entry of visible) {
        const group = visibleGroups.get(entry.blockKey) ?? [];
        group.push(entry);
        visibleGroups.set(entry.blockKey, group);
    }
    return (
        <main className="max-w-5xl space-y-4 p-6">
            <Link
                className="text-primary underline"
                to="/comunicacion/newsletter/recurrentes/$scheduleId"
                params={{ scheduleId }}
            >
                {t(`${scheduleKey}.backToSchedule`)}
            </Link>
            <h1 className="font-bold text-2xl">{t(`${scheduleKey}.runDetail`)}</h1>
            {result.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
            {result.isError && (
                <p role="alert">{scheduleErrorMessage({ error: result.error, t })}</p>
            )}
            {data && (
                <>
                    <div className="flex flex-wrap items-center gap-3">
                        <span>{slotLabel({ instant: data.run.slotAt, locale })}</span>
                        <span>
                            {t(`${scheduleKey}.version`, { number: data.run.versionNumber })}
                        </span>
                        <RunStatus status={data.run.status} />
                        {data.run.isLate && (
                            <Badge variant="outline">{t(`${scheduleKey}.late`)}</Badge>
                        )}
                        {data.run.statusReason && (
                            <span>
                                <RunReason reason={data.run.statusReason} />
                            </span>
                        )}
                    </div>
                    <ScheduleWarnings warnings={data.run.warnings} />
                    {data.run.report.error && (
                        <p className="text-destructive text-sm">{t(`${scheduleKey}.runError`)}</p>
                    )}
                    {data.run.report.blocks && (
                        <ResolutionReport
                            report={{ ...data.run.report, blocks: data.run.report.blocks }}
                        />
                    )}
                    <section className="space-y-2">
                        <h2 className="font-semibold">{t(`${scheduleKey}.items`)}</h2>
                        {Object.entries(data.itemsByBlock).length === 0 && (
                            <p>{t(`${scheduleKey}.noItems`)}</p>
                        )}
                        {[...visibleGroups].map(([blockKey, items]) => (
                            <div
                                key={blockKey}
                                className="rounded-md border p-3 text-sm"
                            >
                                <h3 className="break-all font-medium">{blockKey}</h3>
                                <ol className="list-decimal space-y-1 pl-5">
                                    {items?.map(({ item }) => {
                                        const identity = identityOf(item);
                                        const entity = identity
                                            ? names.refFor(identity)
                                            : undefined;
                                        return (
                                            <li
                                                key={item.id}
                                                className="break-all"
                                            >
                                                {identity ? (
                                                    names.loadError ? (
                                                        <EntityRef loadError={names.loadError} />
                                                    ) : entity ? (
                                                        <EntityRef entity={entity} />
                                                    ) : (
                                                        t('admin-common.listStates.loading')
                                                    )
                                                ) : (
                                                    t('admin-common.states.noData')
                                                )}
                                                {item.isRepeat && (
                                                    <Badge variant="secondary">
                                                        {t(`${scheduleKey}.repeat`)}
                                                    </Badge>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ol>
                            </div>
                        ))}
                        {allItems.length > pageSize && (
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="outline"
                                    disabled={page === 0}
                                    onClick={() => setPage(page - 1)}
                                >
                                    {t('admin-common.tour.prev')}
                                </Button>
                                <span>
                                    {page + 1} / {Math.ceil(allItems.length / pageSize)}
                                </span>
                                <Button
                                    variant="outline"
                                    disabled={(page + 1) * pageSize >= allItems.length}
                                    onClick={() => setPage(page + 1)}
                                >
                                    {t('admin-common.tour.next')}
                                </Button>
                            </div>
                        )}
                    </section>
                    <section className="space-y-2">
                        <h2 className="font-semibold">{t(`${scheduleKey}.campaigns`)}</h2>
                        {data.campaigns.length === 0 && <p>{t(`${scheduleKey}.noCampaigns`)}</p>}
                        <ul>
                            {scheduleLocales.flatMap((language) =>
                                data.campaigns
                                    .filter(({ locale }) => locale === language)
                                    .map(({ campaignId, segmentKey, status }, index) => (
                                        <li key={campaignId}>
                                            <Link
                                                className="text-primary underline"
                                                to="/comunicacion/newsletter/campanas/$campaignId"
                                                params={{ campaignId }}
                                            >
                                                {segmentKey
                                                    ? t(`${scheduleKey}.campaignSegment`, {
                                                          locale: t(
                                                              `${scheduleKey}.locale.${language}`
                                                          ),
                                                          index: index + 1
                                                      })
                                                    : t(`${scheduleKey}.locale.${language}`)}
                                            </Link>{' '}
                                            <Badge variant="outline">
                                                {t(`${scheduleKey}.campaignStatus.${status}`)}
                                            </Badge>
                                        </li>
                                    ))
                            )}
                        </ul>
                    </section>
                </>
            )}
        </main>
    );
}
