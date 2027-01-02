import {
    type IntegrationDeliveryStatus,
    IntegrationDeliveryStatusSchema,
    PermissionEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { adminLogger } from '@/utils/logger';
import {
    type RequeueTarget,
    useIntegrationDeliveries,
    useRequeueIntegrationDeliveries
} from '../hooks/useIntegrations';
import type { WireDelivery } from '../types';
import { IntegrationsTable } from './IntegrationsTable';

const PAGE_SIZE = 25;

/** Requeue mutation plus its success/failure toast (counts only, no payload). */
function useRunRequeue() {
    const { t, tPlural } = useTranslations();
    const { addToast } = useToast();
    const requeue = useRequeueIntegrationDeliveries();

    const run = async (target: RequeueTarget) => {
        try {
            const result = await requeue.mutateAsync(target);
            addToast({
                message: tPlural('admin-integrations.deliveries.requeued', result.requeued),
                variant: 'success'
            });
        } catch (error) {
            adminLogger.error('[DeliveriesPanel] requeue failed', {
                error: error instanceof Error ? error.message : 'unknown'
            });
            addToast({
                message: t('admin-integrations.deliveries.requeueError'),
                variant: 'error'
            });
        }
    };
    return { run, isPending: requeue.isPending };
}

/** "Reencolar" button of one failed or dead row. */
function RequeueRowButton({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    const { run, isPending } = useRunRequeue();
    return (
        <Button
            variant="outline"
            size="sm"
            data-testid="integration-requeue-row"
            disabled={isPending}
            onClick={() => void run({ ids: [id] })}
        >
            {t('admin-integrations.deliveries.requeue')}
        </Button>
    );
}

/** Props of {@link DeliveriesPanel}. */
export type DeliveriesPanelProps = {
    readonly clientId?: string;
    readonly statusFilter?: {
        readonly value: IntegrationDeliveryStatus | null;
        readonly onChange: (status: IntegrationDeliveryStatus | null) => void;
    };
};

/**
 * Deliveries of one client: status filter, last HTTP status and error,
 * attempts, next attempt, server-side pagination, and (MANAGE only) requeue
 * per failed/dead row plus "requeue all failed / dead".
 */
export function DeliveriesPanel({ clientId, statusFilter }: DeliveriesPanelProps) {
    const { t, locale } = useTranslations();
    const [localStatus, setLocalStatus] = useState<IntegrationDeliveryStatus | null>(null);
    const status = statusFilter ? statusFilter.value : localStatus;
    const [page, setPage] = useState(1);
    const query = useIntegrationDeliveries({
        clientId: clientId ?? null,
        status,
        page,
        pageSize: PAGE_SIZE
    });
    const { run: runRequeue, isPending: requeuePending } = useRunRequeue();

    const columns = useMemo<ColumnDef<WireDelivery>[]>(() => {
        const formatDate = (value: string) =>
            new Intl.DateTimeFormat(locale, {
                dateStyle: 'short',
                timeStyle: 'medium',
                hourCycle: 'h23'
            }).format(new Date(value));
        return [
            ...(clientId
                ? []
                : [
                      {
                          id: 'client',
                          header: t('admin-integrations.deliveries.columns.client'),
                          cell: ({ row }: { row: { original: WireDelivery } }) => (
                              <Link
                                  to={ADMIN_ROUTES.integrations.detail}
                                  params={{ id: row.original.client.id }}
                              >
                                  {row.original.client.name}
                              </Link>
                          )
                      }
                  ]),
            {
                id: 'event',
                header: t('admin-integrations.deliveries.columns.event'),
                cell: ({ row }) => (
                    <span>
                        <code>{row.original.event.type}</code> #{row.original.event.seq}
                    </span>
                )
            },
            {
                id: 'status',
                header: t('admin-integrations.deliveries.columns.status'),
                cell: ({ row }) => (
                    <Badge
                        variant={
                            row.original.status === 'delivered'
                                ? 'success'
                                : row.original.status === 'pending'
                                  ? 'secondary'
                                  : 'destructive'
                        }
                    >
                        {t(`admin-integrations.deliveries.status.${row.original.status}`)}
                    </Badge>
                )
            },
            {
                id: 'attempts',
                header: t('admin-integrations.deliveries.columns.attempts'),
                cell: ({ row }) => row.original.attempts
            },
            {
                id: 'lastHttpStatus',
                header: t('admin-integrations.deliveries.columns.lastHttpStatus'),
                cell: ({ row }) => row.original.lastHttpStatus ?? '-'
            },
            {
                id: 'lastError',
                header: t('admin-integrations.deliveries.columns.lastError'),
                cell: ({ row }) => (
                    <span className="break-all font-mono text-xs">
                        {row.original.lastError ?? '-'}
                    </span>
                )
            },
            {
                id: 'nextAttempt',
                header: t('admin-integrations.deliveries.columns.nextAttempt'),
                cell: ({ row }) => formatDate(row.original.nextAttemptAt)
            },
            {
                id: 'actions',
                header: t('admin-integrations.deliveries.columns.actions'),
                cell: ({ row }) =>
                    row.original.status === 'failed' || row.original.status === 'dead' ? (
                        <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_MANAGE]}>
                            <RequeueRowButton id={row.original.id} />
                        </PermissionGate>
                    ) : null
            }
        ];
    }, [t, locale, clientId]);

    return (
        <div
            className="space-y-4"
            data-testid="integration-deliveries-panel"
        >
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1">
                    <label
                        htmlFor="integration-delivery-status"
                        className="font-medium text-sm"
                    >
                        {t('admin-integrations.deliveries.filterStatus')}
                    </label>
                    <select
                        id="integration-delivery-status"
                        data-testid="integration-delivery-status"
                        className="flex h-10 w-48 rounded-md border border-input bg-background px-3 text-sm"
                        value={status ?? ''}
                        onChange={(event) => {
                            const parsed = IntegrationDeliveryStatusSchema.safeParse(
                                event.target.value
                            );
                            (statusFilter?.onChange ?? setLocalStatus)(
                                parsed.success ? parsed.data : null
                            );
                            setPage(1);
                        }}
                    >
                        <option value="">{t('admin-integrations.deliveries.allStatuses')}</option>
                        {IntegrationDeliveryStatusSchema.options.map((option) => (
                            <option
                                key={option}
                                value={option}
                            >
                                {t(`admin-integrations.deliveries.status.${option}`)}
                            </option>
                        ))}
                    </select>
                </div>
                {clientId && (
                    <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_MANAGE]}>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                data-testid="integration-requeue-all-failed"
                                disabled={requeuePending}
                                onClick={() => void runRequeue({ clientId, status: 'failed' })}
                            >
                                {t('admin-integrations.deliveries.requeueAllFailed')}
                            </Button>
                            <Button
                                variant="outline"
                                data-testid="integration-requeue-all-dead"
                                disabled={requeuePending}
                                onClick={() => void runRequeue({ clientId, status: 'dead' })}
                            >
                                {t('admin-integrations.deliveries.requeueAllDead')}
                            </Button>
                        </div>
                    </PermissionGate>
                )}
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
                <p>{t('admin-integrations.deliveries.empty')}</p>
            ) : null}
            {query.data && query.data.items.length > 0 ? (
                <IntegrationsTable
                    testId="integration-deliveries-table"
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
