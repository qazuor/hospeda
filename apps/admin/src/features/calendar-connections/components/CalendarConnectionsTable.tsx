import {
    type AdminCalendarRetryResult,
    type CalendarProviderToken,
    CalendarSyncStatusEnum,
    OccupancySourceEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useRef, useState } from 'react';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    calendarProviderKeys,
    calendarReason,
    calendarRetryErrorKeys,
    calendarStatusKeys
} from '../error-labels';
import { type CalendarRow, useRetryCalendarConnection } from '../hooks';

const retryProviders: Record<OccupancySourceEnum, CalendarProviderToken | null> = {
    [OccupancySourceEnum.MANUAL]: null,
    [OccupancySourceEnum.GOOGLE_CALENDAR]: 'google',
    [OccupancySourceEnum.AIRBNB]: 'airbnb',
    [OccupancySourceEnum.BOOKING]: 'booking',
    [OccupancySourceEnum.OTHER]: 'other'
};
const dateTime = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires'
});
type Outcome = AdminCalendarRetryResult | { readonly status: 'request-failed' };

/** Calendar rows and their retry outcomes, retained across pagination on this screen only. */
export function CalendarConnectionsTable({
    rows,
    stale,
    renderState
}: {
    readonly rows: readonly CalendarRow[];
    readonly stale: boolean;
    readonly renderState: (table: ReactNode) => ReactNode;
}) {
    const { t } = useTranslations();
    const mutation = useRetryCalendarConnection();
    const inFlight = useRef(new Set<string>());
    const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
    const [outcomes, setRetryNotices] = useState<ReadonlyMap<string, Outcome>>(new Map());
    const [lastSuccess, setLastSuccess] = useState<string>();
    const remember = (id: string, outcome: Outcome) => {
        setRetryNotices((previous) => new Map(previous).set(id, outcome));
        if (outcome.status === 'ok') setLastSuccess(id);
    };

    const retry = async (row: CalendarRow, provider: CalendarProviderToken) => {
        if (inFlight.current.has(row.id)) return;
        setLastSuccess(undefined);
        inFlight.current.add(row.id);
        setPending(new Set(inFlight.current));
        try {
            remember(
                row.id,
                await mutation.mutateAsync({ accommodationId: row.accommodationId, provider })
            );
        } catch {
            setRetryNotices((previous) =>
                new Map(previous).set(row.id, { status: 'request-failed' })
            );
        } finally {
            inFlight.current.delete(row.id);
            setPending(new Set(inFlight.current));
        }
    };

    const table = (
        <ReadTable
            busy={stale}
            columns={[
                t('admin-pages.calendarConnections.columns.accommodation'),
                t('admin-pages.calendarConnections.columns.provider'),
                t('admin-pages.calendarConnections.columns.status'),
                t('admin-pages.calendarConnections.columns.lastRun'),
                t('admin-pages.calendarConnections.columns.reason'),
                t('admin-pages.calendarConnections.columns.action')
            ]}
        >
            {rows.map((row) => {
                const outcome = outcomes.get(row.id);
                const terminal = outcome?.status === 'error' && outcome.kind === 'terminal';
                const provider = retryProviders[row.provider];
                const reason = row.lastErrorMessage
                    ? calendarReason({ message: row.lastErrorMessage })
                    : null;
                return (
                    <tr key={row.id}>
                        <td>
                            <Link
                                className="underline"
                                to={ADMIN_ROUTES.accommodations.detail}
                                params={{ id: row.accommodationId }}
                            >
                                {row.accommodationName}
                            </Link>
                        </td>
                        <td>{t(calendarProviderKeys[row.provider])}</td>
                        <td>
                            {t(calendarStatusKeys[row.status])}
                            {!row.isActive && ` · ${t('admin-pages.calendarConnections.inactive')}`}
                        </td>
                        <td>
                            {row.lastSyncAt === null
                                ? t('admin-pages.calendarConnections.noData')
                                : dateTime.format(new Date(row.lastSyncAt))}
                        </td>
                        <td>
                            {reason
                                ? t(reason.key, { status: reason.status })
                                : t('admin-pages.calendarConnections.noData')}
                        </td>
                        <td>
                            {outcome && (
                                <p
                                    role={
                                        outcome.status === 'error' ||
                                        outcome.status === 'request-failed'
                                            ? 'alert'
                                            : 'status'
                                    }
                                >
                                    {outcome.status === 'error'
                                        ? t(calendarRetryErrorKeys[outcome.kind])
                                        : t(
                                              outcome.status === 'ok'
                                                  ? 'admin-pages.calendarConnections.retry.ok'
                                                  : outcome.status === 'skipped'
                                                    ? 'admin-pages.calendarConnections.retry.skipped'
                                                    : 'admin-pages.calendarConnections.retry.requestFailed'
                                          )}
                                </p>
                            )}
                            {terminal && (
                                <Link
                                    className="underline"
                                    to={ADMIN_ROUTES.users.detail}
                                    params={{ id: row.ownerId }}
                                >
                                    {t('admin-pages.calendarConnections.contactHost')}
                                </Link>
                            )}
                            {!terminal &&
                                row.isActive &&
                                row.status === CalendarSyncStatusEnum.ERROR &&
                                provider && (
                                    <Button
                                        variant="outline"
                                        disabled={stale || pending.has(row.id)}
                                        onClick={() => void retry(row, provider)}
                                    >
                                        {t('admin-pages.calendarConnections.retry.label')}
                                    </Button>
                                )}
                        </td>
                    </tr>
                );
            })}
        </ReadTable>
    );
    return (
        <>
            {lastSuccess && !rows.some((row) => row.id === lastSuccess) && (
                <p role="status">{t('admin-pages.calendarConnections.retry.ok')}</p>
            )}
            {renderState(table)}
        </>
    );
}
