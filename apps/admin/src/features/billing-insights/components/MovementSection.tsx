import type { InsightsMovementSchema } from '@repo/schemas';
import type { z } from 'zod';
import { QueryState } from '@/components/screen-shell/QueryState';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { useMovement } from '../hooks/useMovement';

type Movement = z.infer<typeof InsightsMovementSchema>;
type Counts = Extract<Movement, { complete: true }>['counts'];

const reasons = {
    BEYOND_RETENTION: 'admin-billing.insights.movement.retention',
    BEFORE_LIVE_CAPTURE: 'admin-billing.insights.movement.beforeCapture',
    FAILED_FACTS: 'admin-billing.insights.movement.failed',
    PENDING_FACTS: 'admin-billing.insights.movement.pending',
    INVALID_EVENTS: 'admin-billing.insights.movement.invalid'
} as const satisfies Record<Extract<Movement, { complete: false }>['reason'], string>;

const statuses = {
    signups: 'admin-billing.insights.movement.signups',
    reactivations: 'admin-billing.insights.movement.reactivations',
    suspended: 'admin-billing.insights.movement.suspended',
    paused: 'admin-billing.insights.movement.paused',
    cancelScheduled: 'admin-billing.insights.movement.cancelScheduled',
    cancelled: 'admin-billing.insights.movement.cancelled',
    cancelledWhileStopped: 'admin-billing.insights.movement.cancelledWhileStopped'
} as const satisfies Record<keyof Counts['addons'], string>;

const planChanges = {
    upgrades: 'admin-billing.insights.movement.upgrades',
    downgrades: 'admin-billing.insights.movement.downgrades',
    cycleChanges: 'admin-billing.insights.movement.cycleChanges',
    migrations: 'admin-billing.insights.movement.migrations'
} as const satisfies Record<keyof Counts['principals']['planChanges'], string>;

/** Displays recorded movements, or explains why the selected month has no figures. */
export function MovementSection({ month }: { readonly month: string }) {
    const query = useMovement({ month });
    const { t } = useTranslations();
    const data = query.error ? undefined : query.data;
    const noData = t('admin-billing.insights.movement.noData');
    const unavailable = data?.complete === false ? data.reason : undefined;

    return (
        <section
            className="space-y-3 rounded-lg border p-4"
            aria-labelledby="movement-title"
        >
            <h2
                className="font-semibold"
                id="movement-title"
            >
                {t('admin-billing.insights.movement.title')}
            </h2>
            {data?.partial && <p>{t('admin-billing.insights.movement.partial')}</p>}
            {query.error && <p>{noData}</p>}
            <QueryState
                query={{ ...query, data }}
                isEmpty={!data?.counts}
                emptyTitle={noData}
                emptyAction={
                    unavailable && (
                        <>
                            <p>{t(reasons[unavailable])}</p>
                            {unavailable === 'PENDING_FACTS' && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => void query.refetch()}
                                >
                                    {t('admin-billing.insights.movement.retry')}
                                </Button>
                            )}
                        </>
                    )
                }
            >
                {data?.counts && (
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left">
                                <th scope="col">{t('admin-billing.insights.movement.event')}</th>
                                <th scope="col">
                                    {t('admin-billing.insights.movement.principals')}
                                </th>
                                <th scope="col">{t('admin-billing.insights.movement.addons')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(Object.keys(statuses) as (keyof typeof statuses)[]).map((key) => (
                                <tr
                                    key={key}
                                    className="border-t"
                                >
                                    <th
                                        scope="row"
                                        className="py-2 text-left font-normal"
                                    >
                                        {t(statuses[key])}
                                    </th>
                                    <td>{data.counts.principals[key]}</td>
                                    <td>{data.counts.addons[key]}</td>
                                </tr>
                            ))}
                            {(Object.keys(planChanges) as (keyof typeof planChanges)[]).map(
                                (key) => (
                                    <tr
                                        key={key}
                                        className="border-t"
                                    >
                                        <th
                                            scope="row"
                                            className="py-2 text-left font-normal"
                                        >
                                            {t(planChanges[key])}
                                        </th>
                                        <td>{data.counts.principals.planChanges[key]}</td>
                                        <td>
                                            {t('admin-billing.insights.movement.notApplicable')}
                                        </td>
                                    </tr>
                                )
                            )}
                        </tbody>
                    </table>
                )}
            </QueryState>
        </section>
    );
}
