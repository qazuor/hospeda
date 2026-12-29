/**
 * @file useExperienceDepartures.ts
 * @description Staff queries of an experience's departures and reservations,
 * and the cancellation of one departure (HOS-1040). There is no create.
 */

import type {
    AdminExperienceDepartureCancelResultSchema,
    AdminExperienceDepartures,
    AdminExperienceReservation
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** One departure as staff sees it. */
export type AdminDeparture = AdminExperienceDepartures['items'][number];

/** Page size of the reservation detail. */
export const RESERVATIONS_PAGE_SIZE = 20;

/** One page of reservations. */
export interface AdminReservationPage {
    readonly items: readonly AdminExperienceReservation[];
    readonly pagination: { readonly page: number; readonly totalPages: number };
}

const baseKey = (experienceId: string) => ['experiences', 'departures', experienceId] as const;
const basePath = (experienceId: string) => `/api/v1/admin/experiences/${experienceId}`;

/** Every departure of the experience, cancelled and past included. */
export function useExperienceDepartures(experienceId: string) {
    return useQuery({
        queryKey: baseKey(experienceId),
        queryFn: async () => {
            const response = await fetchApi<{ data: AdminExperienceDepartures }>({
                path: `${basePath(experienceId)}/departures`
            });
            return response.data.data.items;
        }
    });
}

/** The reservations of one departure; idle until one is picked. */
export function useDepartureReservations({
    experienceId,
    departureId,
    page
}: {
    readonly experienceId: string;
    readonly departureId: string | null;
    readonly page: number;
}) {
    return useQuery({
        queryKey: [...baseKey(experienceId), departureId, page],
        enabled: departureId !== null,
        queryFn: async () => {
            const query = new URLSearchParams({
                departureId: departureId as string,
                page: String(page),
                pageSize: String(RESERVATIONS_PAGE_SIZE)
            });
            const response = await fetchApi<{ data: AdminReservationPage }>({
                path: `${basePath(experienceId)}/reservations?${query}`
            });
            return response.data.data;
        }
    });
}

/** Cancels a departure with a reason that reaches the travellers and the owner. */
export function useCancelDeparture(experienceId: string) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            departureId,
            reason
        }: {
            readonly departureId: string;
            readonly reason: string;
        }) => {
            const response = await fetchApi<{
                data: z.infer<typeof AdminExperienceDepartureCancelResultSchema>;
            }>({
                path: `${basePath(experienceId)}/departures/${departureId}/cancel`,
                method: 'POST',
                body: { reason }
            });
            return response.data.data;
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: baseKey(experienceId) })
    });
}
