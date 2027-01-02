import { PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';
import { useIntegrationBackfill } from '../hooks/useIntegrations';
import type { WireBackfillReport } from '../types';

/** Props of {@link BackfillControl}. */
export type BackfillControlProps = {
    readonly clientId: string;
    /** The client's slug, for the script command shown when the dry run is too large. */
    readonly clientSlug: string;
    /** Name of the client, shown in the dialog. */
    readonly clientName: string;
};

/**
 * "Carga histórica" button and dialog (spec 7.11, section 9). Clicking runs a
 * dry run first and shows the counts per type; only the explicit confirm runs
 * the real backfill. The real run goes on in the background of the API (202), so
 * the dialog says it started and that its result will be in the audit log; a
 * run already going on (409) is reported as such. A dry run too large to run inside
 * the request (422) shows the script command to run it on the server. MANAGE only.
 */
export function BackfillControl({ clientId, clientSlug, clientName }: BackfillControlProps) {
    const { t } = useTranslations();
    const mutation = useIntegrationBackfill();
    const [open, setOpen] = useState(false);
    const [report, setReport] = useState<WireBackfillReport | null>(null);
    const [started, setStarted] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const run = async (dryRun: boolean) => {
        setError(null);
        try {
            const response = await mutation.mutateAsync({ id: clientId, dryRun });
            if ('started' in response) setStarted(true);
            else setReport(response);
        } catch (backfillError) {
            adminLogger.error('[BackfillControl] backfill failed', {
                error: backfillError instanceof Error ? backfillError.message : 'unknown'
            });
            setError(backfillErrorMessage({ error: backfillError, clientSlug, t }));
        }
    };

    const reset = () => {
        setReport(null);
        setStarted(false);
        setError(null);
    };

    const openAndPreview = () => {
        reset();
        setOpen(true);
        void run(true);
    };

    return (
        <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_MANAGE]}>
            <Button
                variant="outline"
                data-testid="integration-backfill-button"
                onClick={openAndPreview}
            >
                {t('admin-integrations.backfill.button')}
            </Button>
            <Dialog
                open={open}
                onOpenChange={(next) => {
                    if (!next) reset();
                    setOpen(next);
                }}
            >
                <DialogContent
                    className="max-h-[90dvh] overflow-y-auto"
                    data-testid="integration-backfill-dialog"
                >
                    <DialogHeader>
                        <DialogTitle>{t('admin-integrations.backfill.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-integrations.backfill.description')}
                            <span className="mt-2 block font-medium">{clientName}</span>
                        </DialogDescription>
                    </DialogHeader>
                    {mutation.isPending && !report ? (
                        <p>{t('admin-integrations.backfill.running')}</p>
                    ) : null}
                    {error ? (
                        <p
                            role="alert"
                            className="text-destructive text-sm"
                        >
                            {error}
                        </p>
                    ) : null}
                    {started ? (
                        <div
                            className="space-y-2"
                            data-testid="integration-backfill-started"
                        >
                            <h3 className="font-medium">
                                {t('admin-integrations.backfill.startedTitle')}
                            </h3>
                            <p className="text-sm">
                                {t('admin-integrations.backfill.startedBody')}
                            </p>
                        </div>
                    ) : report ? (
                        <BackfillReportView report={report} />
                    ) : null}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setOpen(false)}
                        >
                            {t('admin-integrations.common.close')}
                        </Button>
                        {report?.dryRun && !started ? (
                            <Button
                                data-testid="integration-backfill-confirm"
                                disabled={mutation.isPending}
                                onClick={() => void run(false)}
                            >
                                {mutation.isPending
                                    ? t('admin-integrations.backfill.executing')
                                    : t('admin-integrations.backfill.confirm')}
                            </Button>
                        ) : null}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </PermissionGate>
    );
}

/**
 * The message for a failed backfill request: a run already going on (409), a dry run
 * too large for the panel (422, the only 422 of the route) with the script to run
 * instead, or the generic failure.
 */
function backfillErrorMessage(input: {
    readonly error: unknown;
    readonly clientSlug: string;
    readonly t: ReturnType<typeof useTranslations>['t'];
}): string {
    const { error, t } = input;
    if (isApiError(error) && error.status === 409) {
        return t('admin-integrations.backfill.alreadyRunning');
    }
    if (isApiError(error) && error.status === 422) {
        return t('admin-integrations.backfill.tooLargeForPanel', {
            command: `pnpm integrations:backfill --client=${input.clientSlug} --dry-run`
        });
    }
    return t('admin-integrations.backfill.error');
}

/** The dry-run report: counts per type, quarantined, failed and deferred rows. */
function BackfillReportView({ report }: { readonly report: WireBackfillReport }) {
    const { t, tPlural } = useTranslations();
    return (
        <div
            className="space-y-3"
            data-testid="integration-backfill-dry-run"
        >
            <h3 className="font-medium">{t('admin-integrations.backfill.dryRunTitle')}</h3>
            <p className="text-sm">
                {t('admin-integrations.backfill.dryRunSummary', {
                    inserted: report.inserted,
                    skipped: report.skipped
                })}
            </p>
            {report.byType.length > 0 ? (
                <table className="w-full text-left text-sm">
                    <thead>
                        <tr className="border-b">
                            <th className="p-1">{t('admin-integrations.backfill.columns.type')}</th>
                            <th className="p-1">
                                {t('admin-integrations.backfill.columns.inserted')}
                            </th>
                            <th className="p-1">
                                {t('admin-integrations.backfill.columns.skipped')}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {report.byType.map((row) => (
                            <tr
                                key={row.type}
                                data-testid="integration-backfill-type-row"
                                className="border-b"
                            >
                                <td className="p-1">
                                    <code>{row.type}</code>
                                </td>
                                <td className="p-1">{row.inserted}</td>
                                <td className="p-1">{row.skipped}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            ) : null}
            {report.quarantined > 0 ? (
                <p className="text-sm">
                    {tPlural('admin-integrations.backfill.quarantined', report.quarantined)}
                </p>
            ) : null}
            {report.failures.length > 0 ? (
                <p className="text-sm">
                    {t('admin-integrations.backfill.failures', { count: report.failures.length })}
                </p>
            ) : null}
            {report.deferred > 0 ? (
                <p className="text-sm">
                    {t('admin-integrations.backfill.deferred', { count: report.deferred })}
                </p>
            ) : null}
            <p className="text-muted-foreground text-xs">
                {t('admin-integrations.backfill.dryRunUpperBound')}
            </p>
            <p className="text-muted-foreground text-xs">
                {t('admin-integrations.backfill.approximateDates')}
            </p>
        </div>
    );
}
