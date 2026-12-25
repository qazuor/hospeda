/**
 * WhatsApp spend feature hooks (HOS-3020).
 */
import type { WhatsAppSpendStatus } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

/** Query keys of the WhatsApp spend feature. */
export const whatsappSpendQueryKeys = {
    all: ['whatsapp-spend'] as const,
    status: () => [...whatsappSpendQueryKeys.all, 'status'] as const
};

/** Fetches the month's spend status. */
async function fetchWhatsAppSpend(): Promise<WhatsAppSpendStatus> {
    const result = await fetchApi<{ success: boolean; data: WhatsAppSpendStatus }>({
        path: '/api/v1/admin/whatsapp-assistant/spend'
    });
    return result.data.data;
}

/**
 * Reads the month's spend status. The alerts change at most hourly (cron).
 *
 * @param input.enabled - `false` for users without the permission.
 * @returns The TanStack Query result.
 */
export function useWhatsAppSpendQuery({ enabled = true }: { readonly enabled?: boolean } = {}) {
    return useQuery({
        queryKey: whatsappSpendQueryKeys.status(),
        queryFn: fetchWhatsAppSpend,
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchInterval: 15 * 60 * 1000
    });
}
