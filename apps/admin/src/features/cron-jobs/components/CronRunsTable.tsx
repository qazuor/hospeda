import type { CronRunExecutionMode, CronRunStatus } from '@repo/schemas';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { useTranslations } from '@/hooks/use-translations';
import type { CronRunRow } from '../hooks';

/** Labels for all recorded outcomes. */
export const cronRunStatusKeys = {
    success: 'admin-pages.cronRuns.status.success',
    partial: 'admin-pages.cronRuns.status.partial',
    failed: 'admin-pages.cronRuns.status.failed',
    timeout: 'admin-pages.cronRuns.status.timeout'
} as const satisfies Record<CronRunStatus, string>;

/** Labels for all execution modes. */
export const cronRunModeKeys = {
    scheduled: 'admin-pages.cronRuns.mode.scheduled',
    manual: 'admin-pages.cronRuns.mode.manual'
} as const satisfies Record<CronRunExecutionMode, string>;

const dateTime = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires'
});
const duration = new Intl.NumberFormat('es-AR', { style: 'unit', unit: 'millisecond' });
const count = new Intl.NumberFormat('es-AR');

/** Read-only recent execution history, using names from the cron manifest. */
export function CronRunsTable({
    rows,
    names,
    stale,
    onOpenRun
}: {
    readonly rows: readonly CronRunRow[];
    readonly names: ReadonlyMap<string, string>;
    readonly stale: boolean;
    readonly onOpenRun?: (id: string) => void;
}) {
    const { t } = useTranslations();
    const noData = t('admin-pages.cronRuns.noData');
    return (
        <ReadTable
            busy={stale}
            columns={[
                t('admin-pages.cronRuns.columns.job'),
                t('admin-pages.cronRuns.columns.status'),
                t('admin-pages.cronRuns.columns.mode'),
                t('admin-pages.cronRuns.columns.startedAt'),
                t('admin-pages.cronRuns.columns.duration'),
                t('admin-pages.cronRuns.columns.processed'),
                ...(onOpenRun ? [t('admin-pages.cronRuns.detail.action')] : [])
            ]}
        >
            {rows.map((row) => (
                <tr key={row.id}>
                    <td>{names.get(row.jobName) ?? noData}</td>
                    <td>{t(cronRunStatusKeys[row.status])}</td>
                    <td>
                        {t(cronRunModeKeys[row.executionMode])}
                        {row.dryRun && ` · ${t('admin-pages.cronRuns.dryRun')}`}
                    </td>
                    <td>
                        {row.startedAt === null ? noData : dateTime.format(new Date(row.startedAt))}
                    </td>
                    <td>{row.durationMs === null ? noData : duration.format(row.durationMs)}</td>
                    <td>{row.processed === null ? noData : count.format(row.processed)}</td>
                    {onOpenRun && (
                        <td>
                            <button
                                type="button"
                                className="text-primary underline"
                                disabled={stale}
                                onClick={() => onOpenRun(row.id)}
                            >
                                {t('admin-pages.cronRuns.detail.open')}
                            </button>
                        </td>
                    )}
                </tr>
            ))}
        </ReadTable>
    );
}
