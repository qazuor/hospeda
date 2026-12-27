import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { pickAgeUnit } from '../format-age';
import { useIntegrationClients } from '../hooks/useIntegrations';
import type { WireClientListItem } from '../types';
import { ClientCreateDialog } from './ClientCreateDialog';
import { IntegrationsTable } from './IntegrationsTable';
import { type RevealedCredentials, SecretRevealDialog } from './SecretRevealDialog';

/**
 * Client list tab: the global age of the oldest untranslated fact once above
 * the table, one row per client with its pending / failed / dead counts, and
 * the create button (MANAGE only).
 */
export function ClientsPanel() {
    const { t, tPlural } = useTranslations();
    const query = useIntegrationClients();
    const [creating, setCreating] = useState(false);
    // Plaintext credentials live ONLY here, until the dialog closes.
    const [reveal, setReveal] = useState<RevealedCredentials | null>(null);

    const columns = useMemo<ColumnDef<WireClientListItem>[]>(
        () => [
            {
                id: 'name',
                header: t('admin-integrations.clients.columns.name'),
                cell: ({ row }) => (
                    <Link
                        to={ADMIN_ROUTES.integrations.detail}
                        params={{ id: row.original.id }}
                        className="font-medium text-primary hover:underline"
                    >
                        {row.original.name}
                    </Link>
                )
            },
            {
                id: 'slug',
                header: t('admin-integrations.clients.columns.slug'),
                cell: ({ row }) => <code>{row.original.slug}</code>
            },
            {
                id: 'active',
                header: t('admin-integrations.clients.columns.active'),
                cell: ({ row }) => (
                    <Badge variant={row.original.active ? 'success' : 'secondary'}>
                        {row.original.active
                            ? t('admin-integrations.clients.active')
                            : t('admin-integrations.clients.inactive')}
                    </Badge>
                )
            },
            {
                id: 'webhook',
                header: t('admin-integrations.clients.columns.webhook'),
                cell: ({ row }) =>
                    row.original.webhookUrl ? (
                        <span className="break-all">{row.original.webhookUrl}</span>
                    ) : (
                        <span className="text-muted-foreground">
                            {t('admin-integrations.clients.noWebhook')}
                        </span>
                    )
            },
            {
                id: 'types',
                header: t('admin-integrations.clients.columns.types'),
                cell: ({ row }) =>
                    row.original.eventTypes.length === 0
                        ? t('admin-integrations.common.none')
                        : row.original.eventTypes.join(', ')
            },
            {
                id: 'pending',
                header: t('admin-integrations.clients.columns.pending'),
                cell: ({ row }) => (
                    <span data-testid="integration-count-pending">
                        {row.original.deliveryCounts.pending}
                    </span>
                )
            },
            {
                id: 'failed',
                header: t('admin-integrations.clients.columns.failed'),
                cell: ({ row }) => (
                    <span data-testid="integration-count-failed">
                        {row.original.deliveryCounts.failed}
                    </span>
                )
            },
            {
                id: 'dead',
                header: t('admin-integrations.clients.columns.dead'),
                cell: ({ row }) => (
                    <span data-testid="integration-count-dead">
                        {row.original.deliveryCounts.dead}
                    </span>
                )
            }
        ],
        [t]
    );

    const age = query.data?.oldestUntranslatedFactAgeSeconds;
    const agePiece = typeof age === 'number' ? pickAgeUnit({ seconds: age }) : null;

    return (
        <div
            className="space-y-4"
            data-testid="integration-clients-panel"
        >
            <div className="flex items-start justify-between gap-4">
                <p
                    data-testid="integration-oldest-fact"
                    className="text-sm"
                >
                    <span className="font-medium">
                        {t('admin-integrations.clients.oldestFact')}:{' '}
                    </span>
                    {query.data
                        ? agePiece
                            ? tPlural(
                                  `admin-integrations.clients.age.${agePiece.unit}`,
                                  agePiece.count
                              )
                            : t('admin-integrations.clients.oldestFactNone')
                        : '-'}
                </p>
                <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_MANAGE]}>
                    <Button
                        data-testid="integration-new-client"
                        onClick={() => setCreating(true)}
                    >
                        {t('admin-integrations.clients.newClient')}
                    </Button>
                </PermissionGate>
            </div>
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
                <p>{t('admin-integrations.clients.empty')}</p>
            ) : null}
            {query.data && query.data.items.length > 0 ? (
                <IntegrationsTable
                    testId="integration-clients-table"
                    rows={query.data.items}
                    columns={columns}
                    getRowId={(row) => row.id}
                />
            ) : null}
            <ClientCreateDialog
                open={creating}
                onOpenChange={setCreating}
                onCreated={setReveal}
            />
            <SecretRevealDialog
                reveal={reveal}
                onClose={() => setReveal(null)}
            />
        </div>
    );
}
