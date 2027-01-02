import type { CronRunStatus } from '@repo/schemas';
import { QueryState } from '@/components/screen-shell/QueryState';
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle
} from '@/components/ui/sheet';
import { useTranslations } from '@/hooks/use-translations';
import { useCronRunDetail } from '../hooks';
import { cronRunStatusKeys } from './CronRunsTable';

const statusStyles = {
    success: 'text-success',
    partial: 'text-warning',
    failed: 'text-destructive',
    timeout: 'text-destructive'
} as const satisfies Record<CronRunStatus, string>;
const duration = new Intl.NumberFormat('es-AR', { style: 'unit', unit: 'millisecond' });
const count = new Intl.NumberFormat('es-AR');
const uuidPattern = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** Shows the recorded result in a URL-addressable, read-only drawer. */
export function CronRunDetail({
    id,
    onClose
}: {
    readonly id: string;
    readonly onClose: () => void;
}) {
    const { t } = useTranslations();
    const query = useCronRunDetail({ id });
    const run = query.data;
    const noData = t('admin-pages.cronRuns.noData');
    const redact = (text: string) =>
        text.replace(uuidPattern, t('admin-pages.cronRuns.detail.hiddenId'));
    const entries = Object.entries(run?.details ?? {}).map(([key, value]) => ({
        key,
        text:
            value == null
                ? noData
                : redact(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
    }));
    const large =
        entries.length > 8 || entries.some(({ key, text }) => key.length + text.length > 240);
    const details = entries.length ? (
        <dl className="space-y-2">
            {entries.map(({ key, text }) => (
                <div
                    key={key}
                    className="rounded border p-2"
                >
                    <dt className="break-all font-medium">{redact(key)}</dt>
                    <dd className="whitespace-pre-wrap break-all text-sm">{text}</dd>
                </div>
            ))}
        </dl>
    ) : (
        <p>{noData}</p>
    );

    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <SheetContent className="overflow-y-auto">
                <SheetHeader>
                    <SheetTitle>{t('admin-pages.cronRuns.detail.title')}</SheetTitle>
                    <SheetDescription>
                        {t('admin-pages.cronRuns.detail.description')}
                    </SheetDescription>
                </SheetHeader>
                <div className="space-y-4 px-4 pb-4">
                    <QueryState
                        query={query}
                        isEmpty={!run}
                        emptyTitle={noData}
                        notFoundTitle={t('admin-pages.cronRuns.detail.notFound')}
                    >
                        {run && (
                            <>
                                <dl className="grid grid-cols-[1fr_auto] gap-2 text-sm">
                                    <dt>{t('admin-pages.cronRuns.columns.status')}</dt>
                                    <dd className={statusStyles[run.status]}>
                                        {t(cronRunStatusKeys[run.status])}
                                    </dd>
                                    <dt>{t('admin-pages.cronRuns.columns.duration')}</dt>
                                    <dd>
                                        {run.durationMs == null
                                            ? noData
                                            : duration.format(run.durationMs)}
                                    </dd>
                                    <dt>{t('admin-pages.cronRuns.columns.processed')}</dt>
                                    <dd>
                                        {run.processed == null
                                            ? noData
                                            : count.format(run.processed)}
                                    </dd>
                                    <dt>{t('admin-pages.cronRuns.detail.errors')}</dt>
                                    <dd>
                                        {run.errors == null ? noData : count.format(run.errors)}
                                    </dd>
                                </dl>
                                <div>
                                    <h3 className="font-semibold">
                                        {t('admin-pages.cronRuns.detail.message')}
                                    </h3>
                                    <p className="whitespace-pre-wrap break-all">
                                        {run.errorMessage ? redact(run.errorMessage) : noData}
                                    </p>
                                </div>
                                {large ? (
                                    <details className="space-y-2">
                                        <summary className="cursor-pointer font-semibold">
                                            {t('admin-pages.cronRuns.detail.details')}
                                        </summary>
                                        {details}
                                    </details>
                                ) : (
                                    <div className="space-y-2">
                                        <h3 className="font-semibold">
                                            {t('admin-pages.cronRuns.detail.details')}
                                        </h3>
                                        {details}
                                    </div>
                                )}
                            </>
                        )}
                    </QueryState>
                </div>
            </SheetContent>
        </Sheet>
    );
}
