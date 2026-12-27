/**
 * @file experience-reservations.ts
 * @description Typed calls to the departure reservation endpoints (HOS-1040):
 * the traveller's request, list and cancel, and the owner's list and answers.
 *
 * @module lib/api/experience-reservations
 */

import type {
    ExperienceReservationGuest,
    ExperienceReservationOwner,
    ExperienceReservationRequest
} from '@repo/schemas';
import { apiClient } from './client';

const REQUEST_PATH = '/api/v1/protected/experience-departure-reservations';
const MINE_PATH = '/api/v1/protected/me/experience-departure-reservations';
const ownerPath = (experienceId: string) =>
    `/api/v1/protected/experiences/${encodeURIComponent(experienceId)}/reservations`;

/** An owner answer to one reservation. */
export type ExperienceOwnerAction = 'accept' | 'reject' | 'cancel';

/** Departure reservation calls. */
export const experienceReservationsApi = {
    request: ({ body }: { readonly body: ExperienceReservationRequest }) =>
        apiClient.postProtected<{ readonly reservation: ExperienceReservationGuest }>({
            path: REQUEST_PATH,
            body
        }),
    listMine: ({ cookieHeader }: { readonly cookieHeader?: string } = {}) =>
        apiClient.getProtected<{ readonly items: readonly ExperienceReservationGuest[] }>({
            path: MINE_PATH,
            cookieHeader
        }),
    cancelMine: ({ id }: { readonly id: string }) =>
        apiClient.postProtected<{ readonly reservation: ExperienceReservationGuest }>({
            path: `${MINE_PATH}/${encodeURIComponent(id)}/cancel`,
            body: {}
        }),
    listForOwner: ({ experienceId }: { readonly experienceId: string }) =>
        apiClient.getProtected<{ readonly items: readonly ExperienceReservationOwner[] }>({
            path: ownerPath(experienceId)
        }),
    decide: ({
        experienceId,
        reservationId,
        action,
        note
    }: {
        readonly experienceId: string;
        readonly reservationId: string;
        readonly action: ExperienceOwnerAction;
        readonly note?: string;
    }) =>
        apiClient.postProtected<{ readonly reservation: ExperienceReservationOwner }>({
            path: `${ownerPath(experienceId)}/${encodeURIComponent(reservationId)}/${action}`,
            body: note ? { note } : {}
        })
};
