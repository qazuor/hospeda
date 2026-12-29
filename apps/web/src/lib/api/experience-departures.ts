import type {
    ExperienceDepartureCreate,
    ExperienceDeparturePatch,
    ExperienceDepartureRepeatResult,
    OwnerExperienceDepartures,
    PublicExperienceDepartures
} from '@repo/schemas';
import { isDepartureFull } from '@/lib/experience/departure-view';
import { apiClient } from './client';

const ownerPath = (id: string) =>
    `/api/v1/protected/experiences/${encodeURIComponent(id)}/departures`;

/** Protected editor operations and anonymous public read. */
export const experienceDeparturesApi = {
    list: ({ id }: { id: string }) =>
        apiClient.getProtected<OwnerExperienceDepartures>({ path: ownerPath(id) }),
    create: ({ id, body }: { id: string; body: ExperienceDepartureCreate }) =>
        apiClient.postProtected({ path: ownerPath(id), body }),
    patch: ({
        id,
        departureId,
        body
    }: {
        id: string;
        departureId: string;
        body: ExperienceDeparturePatch;
    }) => apiClient.patch({ path: `${ownerPath(id)}/${encodeURIComponent(departureId)}`, body }),
    repeat: ({ id, departureId, until }: { id: string; departureId: string; until: string }) =>
        apiClient.postProtected<ExperienceDepartureRepeatResult>({
            path: `${ownerPath(id)}/${encodeURIComponent(departureId)}/repeat`,
            body: { until }
        }),
    remove: ({ id, departureId }: { id: string; departureId: string }) =>
        apiClient.delete({ path: `${ownerPath(id)}/${encodeURIComponent(departureId)}` }),
    upcoming: ({ id }: { id: string }) =>
        apiClient.get<PublicExperienceDepartures>({
            path: `/api/v1/public/experiences/${encodeURIComponent(id)}/departures`
        })
};

/** Departure scheduling and presentation use the destination's Argentina time. */
export const DEPARTURE_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Component-facing projection; the public API guarantees the order. */
export function transformExperienceDepartures({ items }: PublicExperienceDepartures) {
    return items.map(({ id, startsAt, status, remaining, guide, bookable }) => ({
        id,
        startsAt,
        full: isDepartureFull({ status, remaining }),
        remaining,
        guide,
        bookable
    }));
}
