import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useQuarantinedIntegrationEvents } from '../hooks/useIntegrations';
import type { WireQuarantinedEvent } from '../types';
import { IntegrationsTable } from './IntegrationsTable';

const PAGE_SIZE = 25;

/** Quarantined events tab: never served or pushed, listed with the validation error. */
export function QuarantinePanel() {
    const { t, locale } = useTranslations();
    const [page, setPage] = useState(1);
    const query = useQuarantinedIntegrationEvents({ page, pageSize: PAGE_SIZE });

    const columns = useMemo<ColumnDef<WireQuarantinedEvent>[]>(() => {
        const formatDate = (value: string) =>
            new Intl.DateTimeFormat(locale, {
                dateStyle: 'short',
                timeStyle: 'medium',
                hourCycle: 'h23'
            }).format(new Date(value));
        return [
            {
                id: 'seq',
                header: t('admin-integrations.quarantine.columns.seq'),
                cell: ({ row }) => row.original.seq
            },
            {
                id: 'type',
                header: t('admin-integrations.quarantine.columns.type'),
                cell: ({ row }) => <code>{row.original.type}</code>
            },
            {
                id: 'occurredAt',
                header: t('admin-integrations.quarantine.columns.occurredAt'),
                cell: ({ row }) => formatDate(row.original.occurredAt)
            },
            {
                id: 'quarantinedAt',
                header: t('admin-integrations.quarantine.columns.quarantinedAt'),
                cell: ({ row }) => formatDate(row.original.quarantinedAt)
            },
            {
                id: 'reason',
                header: t('admin-integrations.quarantine.columns.reason'),
                cell: ({ row }) => (
                    <span className="break-all font-mono text-xs">
                        {row.original.quarantineReason}
                    </span>
                )
            }
        ];
    }, [t, locale]);

    return (
        <div
            className="space-y-4"
            data-testid="integration-quarantine-panel"
        >
            <p className="text-muted-foreground text-sm">
                {t('admin-integrations.quarantine.description')}
            </p>
            {query.isLoading ? <p>{t('admin-integrations.common.loading')}</p> : null}
            {query.isError ? (
                <div
                    role="alert"
                    className="space-y-2"
                >
                    <p>{t('admin-integrations.common.loadError')}</p>
                    <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                    >
                        {t('admin-integrations.common.retry')}
                    </Button>
                </div>
            ) : null}
            {query.data && query.data.items.length === 0 ? (
                <p>{t('admin-integrations.quarantine.empty')}</p>
            ) : null}
            {query.data && query.data.items.length > 0 ? (
                <IntegrationsTable
                    testId="integration-quarantine-table"
                    rows={query.data.items}
                    columns={columns}
                    getRowId={(row) => row.id}
                    pagination={query.data.pagination}
                    onPageChange={setPage}
                />
            ) : null}
        </div>
    );
}
