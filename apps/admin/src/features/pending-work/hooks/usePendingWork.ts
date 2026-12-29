import { PendingQueueKeySchema, PendingWorkResponseSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { adminLogger } from '@/utils/logger';
import type { KnownQueue } from '../order-queues';

/** Reads the validated snapshot and keeps unknown queues out of the visible total. */
export function usePendingWork() {
    return useQuery({
        queryKey: ['pending-work'],
        staleTime: 60_000,
        refetchOnWindowFocus: 'always',
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: '/api/v1/admin/pending-work',
                schema: PendingWorkResponseSchema,
                signal
            });
            const queues: KnownQueue[] = [];
            let unreadableCount = 0;
            let knownTotal = 0;
            for (const queue of data.queues) {
                const key = PendingQueueKeySchema.safeParse(queue.key);
                if (!key.success) {
                    adminLogger.warn('Unknown pending work queue', { key: queue.key });
                    unreadableCount += 1;
                    continue;
                }
                queues.push({ ...queue, key: key.data });
                if (queue.status === 'ok') knownTotal += queue.count;
                else unreadableCount += 1;
            }
            return { queues, generatedAt: data.generatedAt, knownTotal, unreadableCount };
        }
    });
}
