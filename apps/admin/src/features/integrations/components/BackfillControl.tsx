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
import { adminLogger } from '@/utils/logger';
import { useIntegrationBackfill } from '../hooks/useIntegrations';
import type { WireBackfillReport } from '../types';

/** Props of {@link BackfillControl}. */
export type BackfillControlProps = {
    readonly clientId: string;
};

/**
 * "Carga histórica" button and dialog (spec 7.11, section 9). Clicking runs a
 * dry run first and shows the counts per type; only the explicit confirm runs
 * the real backfill, whose inserted/skipped totals replace the preview.
 * MANAGE only.
 */
export function BackfillControl({ clientId }: BackfillControlProps) {
    const { t } = useTranslations();
    const mutation = useIntegrationBackfill();
    const [open, setOpen] = useState(false);
    const [report, setReport] = useState<WireBackfillReport | null>(null);
    const [error, setError] = useState<string | null>(null);

    const run = async (dryRun: boolean) => {
        setError(null);
        try {
            setReport(await mutation.mutateAsync({ id: clientId, dryRun }));
        } catch (backfillError) {
            adminLogger.error('[BackfillControl] backfill failed', {
                error: backfillError instanceof Error ? backfillError.message : 'unknown'
            });
            setError(t('admin-integrations.backfill.error'));
        }
    };

    const openAndPreview = () => {
        setReport(null);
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
                    if (!next) {
                        setReport(null);
                        setError(null);
                    }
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
                    {report ? <BackfillReportView report={report} /> : null}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setOpen(false)}
                        >
                            {t('admin-integrations.common.close')}
                        </Button>
                        {report?.dryRun ? (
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

function BackfillReportView({ report }: { readonly report: WireBackfillReport }) {
    const { t } = useTranslations();
    return (
        <div
            className="space-y-3"
            data-testid={
                report.dryRun ? 'integration-backfill-dry-run' : 'integration-backfill-result'
            }
        >
            <h3 className="font-medium">
                {report.dryRun
                    ? t('admin-integrations.backfill.dryRunTitle')
                    : t('admin-integrations.backfill.resultTitle')}
            </h3>
            <p className="text-sm">
                {t(
                    report.dryRun
                        ? 'admin-integrations.backfill.dryRunSummary'
                        : 'admin-integrations.backfill.resultSummary',
                    { inserted: report.inserted, skipped: report.skipped }
                )}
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
                    {t('admin-integrations.backfill.quarantined', { count: report.quarantined })}
                </p>
            ) : null}
            {report.failures.length > 0 ? (
                <p className="text-sm">
                    {t('admin-integrations.backfill.failures', { count: report.failures.length })}
                </p>
            ) : null}
            <p className="text-muted-foreground text-xs">
                {t('admin-integrations.backfill.approximateDates')}
            </p>
        </div>
    );
}
