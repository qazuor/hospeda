import type {
    CreateIntegrationClientInput,
    IntegrationDeliveryStatus,
    IntegrationRequeueableDeliveryStatus,
    UpdateIntegrationClientInput
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import type {
    ClientListData,
    PagedData,
    WireBackfillResponse,
    WireClient,
    WireDelivery,
    WireQuarantinedEvent,
    WireReveal
} from '../types';

/**
 * Query and mutation hooks of the admin integrations section (HOS-2780).
 *
 * Reveal mutations (create, rotate-key, rotate-secret) return plaintext
 * credentials. They use `gcTime: 0` and callers read the value from
 * `mutateAsync`'s result into component state; nothing here puts a credential
 * in the query cache.
 *
 * @module features/integrations/hooks/useIntegrations
 */

/** Query keys of the integrations section. */
export const integrationQueryKeys = {
    all: ['integrations'] as const,
    clients: () => ['integrations', 'clients'] as const,
    deliveries: (filter: {
        readonly clientId: string | null;
        readonly status: IntegrationDeliveryStatus | null;
        readonly page: number;
        readonly pageSize: number;
    }) => ['integrations', 'deliveries', filter] as const,
    quarantined: (page: number, pageSize: number) =>
        ['integrations', 'quarantined', page, pageSize] as const
};

/** Lists every client with its delivery counts and the oldest untranslated fact age. */
export function useIntegrationClients() {
    return useQuery({
        queryKey: integrationQueryKeys.clients(),
        queryFn: async (): Promise<ClientListData> => {
            const response = await fetchApi<{ data: ClientListData }>({
                path: `/api/v1/admin/integrations/clients`
            });
            return response.data.data;
        },
        retry: false
    });
}

/** Creates a client; resolves with the one-time reveal. */
export function useCreateIntegrationClient() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        gcTime: 0,
        mutationFn: async (body: CreateIntegrationClientInput): Promise<WireReveal> => {
            const response = await fetchApi<{ data: WireReveal }>({
                path: `/api/v1/admin/integrations/clients`,
                method: 'POST',
                body
            });
            return response.data.data;
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: integrationQueryKeys.clients() })
    });
}

/** Edits name, webhook URL, event types or active flag of a client. */
export function useUpdateIntegrationClient() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            id,
            body
        }: {
            readonly id: string;
            readonly body: UpdateIntegrationClientInput;
        }): Promise<WireClient> => {
            const response = await fetchApi<{ data: WireClient }>({
                path: `/api/v1/admin/integrations/clients/${id}`,
                method: 'PATCH',
                body
            });
            return response.data.data;
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: integrationQueryKeys.clients() })
    });
}

/** Which credential a rotation replaces. */
export type RotateKind = 'key' | 'secret';

/** Rotates the API key or the signing secret; resolves with the one-time reveal. */
export function useRotateIntegrationCredential() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        gcTime: 0,
        mutationFn: async ({
            id,
            kind,
            graceHours
        }: {
            readonly id: string;
            readonly kind: RotateKind;
            readonly graceHours: number;
        }): Promise<WireReveal> => {
            const response = await fetchApi<{ data: WireReveal }>({
                path:
                    kind === 'key'
                        ? `/api/v1/admin/integrations/clients/${id}/rotate-key`
                        : `/api/v1/admin/integrations/clients/${id}/rotate-secret`,
                method: 'POST',
                body: { graceHours }
            });
            return response.data.data;
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: integrationQueryKeys.clients() })
    });
}

/**
 * Runs the historical backfill of a client. A dry run answers its report; a real run
 * answers `{ started, runId }` at once and goes on in the background of the API.
 */
export function useIntegrationBackfill() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        gcTime: 0,
        mutationFn: async ({
            id,
            dryRun
        }: {
            readonly id: string;
            readonly dryRun: boolean;
        }): Promise<WireBackfillResponse> => {
            const response = await fetchApi<{ data: WireBackfillResponse }>({
                path: `/api/v1/admin/integrations/clients/${id}/backfill`,
                method: 'POST',
                body: { dryRun }
            });
            return response.data.data;
        },
        onSuccess: (_report, variables) => {
            if (!variables.dryRun) {
                void queryClient.invalidateQueries({ queryKey: integrationQueryKeys.all });
            }
        }
    });
}

/** One page of the deliveries of a client, optionally filtered by status. */
export function useIntegrationDeliveries({
    clientId,
    status,
    page,
    pageSize
}: {
    readonly clientId: string | null;
    readonly status: IntegrationDeliveryStatus | null;
    readonly page: number;
    readonly pageSize: number;
}) {
    return useQuery({
        queryKey: integrationQueryKeys.deliveries({ clientId, status, page, pageSize }),
        queryFn: async (): Promise<PagedData<WireDelivery>> => {
            const params = new URLSearchParams({
                page: String(page),
                pageSize: String(pageSize)
            });
            if (clientId !== null) params.set('clientId', clientId);
            if (status) params.set('status', status);
            const response = await fetchApi<{ data: PagedData<WireDelivery> }>({
                path: `/api/v1/admin/integrations/deliveries?${params.toString()}`
            });
            return response.data.data;
        },
        retry: false
    });
}

/** Requeue target: explicit ids, or every delivery of a client in one state. */
export type RequeueTarget =
    | { readonly ids: readonly string[] }
    | {
          readonly clientId: string;
          readonly status: IntegrationRequeueableDeliveryStatus;
      };

/** Requeues deliveries; resolves with how many are pending again. */
export function useRequeueIntegrationDeliveries() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (target: RequeueTarget): Promise<{ readonly requeued: number }> => {
            const response = await fetchApi<{ data: { requeued: number } }>({
                path: `/api/v1/admin/integrations/deliveries/requeue`,
                method: 'POST',
                body: target
            });
            return response.data.data;
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['integrations', 'deliveries'] });
            void queryClient.invalidateQueries({ queryKey: integrationQueryKeys.clients() });
        }
    });
}

/** One page of quarantined events. */
export function useQuarantinedIntegrationEvents({
    page,
    pageSize
}: {
    readonly page: number;
    readonly pageSize: number;
}) {
    return useQuery({
        queryKey: integrationQueryKeys.quarantined(page, pageSize),
        queryFn: async (): Promise<PagedData<WireQuarantinedEvent>> => {
            const response = await fetchApi<{ data: PagedData<WireQuarantinedEvent> }>({
                path: `/api/v1/admin/integrations/events/quarantined?page=${page}&pageSize=${pageSize}`
            });
            return response.data.data;
        },
        retry: false
    });
}
