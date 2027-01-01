/**
 * The photos of one unit group or one common area of a complex or hotel, for the team (HOS-55,
 * U13.4): what the gallery shows when it is filtered, and the order of those photos.
 *
 * A group has its own photos and its own order. The photos of an area are photos of the general
 * gallery with a label, so their order is part of the order of the whole gallery.
 */
import {
    type AccommodationMedia,
    AccommodationMediaListOutputSchema,
    OwnerUnitGroupPhotosSchema,
    UnitGroupPhotoOrderHttpSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';
import { isApiError } from '@/lib/errors';
import { mayHaveHappened } from '../utils/unit-write-error';
import { invalidateAccommodationDetail } from './accommodationQueryKeys';
import { commonAreasQueryKeys, fetchCommonAreas } from './useAccommodationCommonAreas';
import { accommodationMediaQueryKeys } from './useAccommodationMedia';
import { accommodationUnitsQueryKeys, requireConnection } from './useAccommodationUnits';

const ROOT = '/api/v1/admin/accommodations';

/** Whose photos are shown. */
export interface PhotoOwner {
    readonly kind: 'group' | 'area';
    readonly id: string;
    readonly name: string;
}

/** Why an order was not saved, by the name of its text. */
export type PhotoOrderErrorKind = 'changed' | 'unconfirmed';

/** An order the panel knows it did not save, or does not know if it did. */
export class PhotoOrderError extends Error {
    readonly kind: PhotoOrderErrorKind;

    constructor(kind: PhotoOrderErrorKind) {
        super(kind);
        this.name = 'PhotoOrderError';
        this.kind = kind;
    }
}

/** What every request about the photos of an owner needs. */
interface OwnedPhotosInput {
    readonly accommodationId: string;
    readonly owner: PhotoOwner;
}

async function fetchGeneralPhotos({
    accommodationId,
    signal
}: {
    readonly accommodationId: string;
    readonly signal?: AbortSignal;
}): Promise<readonly AccommodationMedia[]> {
    const { data } = await fetchApi({
        path: `${ROOT}/${accommodationId}/media?state=visible`,
        schema: AccommodationMediaListOutputSchema,
        route: `${ROOT}/:id/media`,
        signal: withTimeLimit({ signal })
    });
    return data.media;
}

async function fetchGroupPhotos({
    accommodationId,
    owner,
    signal
}: OwnedPhotosInput & { readonly signal?: AbortSignal }): Promise<readonly AccommodationMedia[]> {
    const { data } = await fetchApi({
        path: `${ROOT}/${accommodationId}/unit-groups/${owner.id}/media`,
        schema: OwnerUnitGroupPhotosSchema,
        route: `${ROOT}/:id/unit-groups/:groupId/media`,
        signal: withTimeLimit({ signal })
    });
    return data.media;
}

/**
 * Reads the visible photos of a unit group, in order.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.owner - Whose photos. For an area it reads nothing: they come with the gallery
 */
export function useUnitGroupPhotos({ accommodationId, owner }: OwnedPhotosInput) {
    return useQuery({
        // Under the key of the gallery, so every change to a photo refreshes these too.
        queryKey: [
            ...accommodationMediaQueryKeys.list(accommodationId),
            'group',
            owner.id
        ] as const,
        queryFn: ({ signal }) => fetchGroupPhotos({ accommodationId, owner, signal }),
        enabled: owner.kind === 'group'
    });
}

/** Refreshes everything that shows the photos of a complex or hotel. */
export function useRefreshPhotos(accommodationId: string) {
    const queryClient = useQueryClient();
    return async (): Promise<void> => {
        void queryClient.invalidateQueries({
            queryKey: invalidateAccommodationDetail(accommodationId)
        });
        void queryClient.invalidateQueries({
            queryKey: accommodationUnitsQueryKeys.all(accommodationId)
        });
        await Promise.all([
            queryClient.invalidateQueries({
                queryKey: accommodationMediaQueryKeys.all(accommodationId)
            }),
            queryClient.invalidateQueries({ queryKey: commonAreasQueryKeys.all(accommodationId) })
        ]);
    };
}

/** An order to save. */
export interface PhotoOrderInput {
    readonly owner: PhotoOwner;
    /** Every photo of the owner that was on the screen, in the new order. */
    readonly mediaIds: readonly string[];
}

/**
 * Puts the photos of an area in their new order without moving any other photo of the gallery.
 *
 * @param input.gallery - Every visible photo, in order
 * @param input.mediaIds - The ones of the area, in the new order
 * @returns The order of the whole gallery, or `null` when one of the area is not there any more
 */
export function mergeAreaOrder({
    gallery,
    mediaIds
}: {
    readonly gallery: readonly string[];
    readonly mediaIds: readonly string[];
}): readonly string[] | null {
    if (!mediaIds.every((id) => gallery.includes(id))) return null;
    const next = [...mediaIds];
    return gallery.map((id) => (mediaIds.includes(id) ? (next.shift() ?? id) : id));
}

/** Saves the order of the photos of a group or an area, each by its own route. */
export function useSavePhotoOrder(accommodationId: string) {
    const refresh = useRefreshPhotos(accommodationId);

    /** The photos of the owner as the API has them now, in order. */
    async function readOrder(owner: PhotoOwner, among: readonly string[]): Promise<string[]> {
        const photos =
            owner.kind === 'group'
                ? await fetchGroupPhotos({ accommodationId, owner })
                : await fetchGeneralPhotos({ accommodationId });
        const ids = photos.map(({ id }) => id);
        return owner.kind === 'group' ? ids : ids.filter((id) => among.includes(id));
    }

    async function send({ owner, mediaIds }: PhotoOrderInput): Promise<void> {
        if (owner.kind === 'group') {
            await fetchApi({
                path: `${ROOT}/${accommodationId}/unit-groups/${owner.id}/media/order`,
                method: 'PUT',
                body: { mediaIds },
                schema: UnitGroupPhotoOrderHttpSchema,
                route: `${ROOT}/:id/unit-groups/:groupId/media/order`,
                signal: withTimeLimit()
            });
            return;
        }
        // The whole gallery travels, so it is read now: the one on the screen may be old. A photo
        // that left the area is still in the gallery, and only the areas tell.
        const [photos, areas] = await Promise.all([
            fetchGeneralPhotos({ accommodationId }),
            fetchCommonAreas({ accommodationId })
        ]);
        const ofArea = areas.find(({ id }) => id === owner.id)?.mediaIds ?? [];
        if (!mediaIds.every((id) => ofArea.includes(id))) throw new PhotoOrderError('changed');
        const gallery = photos.filter((photo) => !photo.isCoverProposal).map(({ id }) => id);
        const orderedIds = mergeAreaOrder({ gallery, mediaIds });
        if (!orderedIds) throw new PhotoOrderError('changed');
        await fetchApi({
            path: `${ROOT}/${accommodationId}/media/reorder`,
            method: 'PATCH',
            body: { orderedIds },
            schema: AccommodationMediaListOutputSchema,
            route: `${ROOT}/:id/media/reorder`,
            signal: withTimeLimit()
        });
    }

    return useMutation({
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        onMutate: requireConnection,
        mutationFn: async (input: PhotoOrderInput): Promise<void> => {
            try {
                await send(input);
            } catch (error) {
                if (error instanceof PhotoOrderError) throw error;
                // The order names every photo: the API refuses it when they are others.
                if (isApiError(error) && error.status === 400) throw new PhotoOrderError('changed');
                if (!mayHaveHappened(error)) throw error;
                const now = await readOrder(input.owner, input.mediaIds).catch(() => null);
                if (now?.join() === input.mediaIds.join()) return;
                throw new PhotoOrderError('unconfirmed');
            }
        },
        onSettled: refresh
    });
}
