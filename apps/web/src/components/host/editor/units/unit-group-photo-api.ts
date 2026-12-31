/**
 * @file unit-group-photo-api.ts
 * @description The photos of a unit group (HOS-55), behind the same adapter the photo editor uses
 * for a listing. A write that got no answer is looked up on the server before saying anything, and
 * it is never sent twice.
 */

import type { UnitNoun } from '@repo/schemas';
import { accommodationMediaApi } from '@/lib/api/endpoints-protected';
import {
    type ListingPhotoApi,
    type ListingPhotoRow,
    type PhotoAllowance,
    toListingPhotoRow
} from '@/lib/api/listing-photo-api';
import type { ApiError, ApiResult } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { uploadEntityImage } from '@/lib/media/upload-entity';
import { readUnitWords } from './unit-words';
import { mayHaveHappened, mayStillHappen } from './unit-write-outcome';

const ROOT = 'accommodation-units.editor.photos.error';

/** Nobody knows whether the photo is in the group. Its message is ready to show. */
export class UnconfirmedPhotoError extends Error {}

/** What the photos of a group tell to who draws them. */
export interface UnitGroupPhotoEvents {
    /** A change was saved. A new photo is told when its whole batch ends. */
    readonly onSaved: (change: 'removed' | 'order' | 'text') => void;
    /** A write was refused or got lost, so what is on the screen may be old. */
    readonly onFailed: () => void;
}

/** The photos and the maximum, as one read answers them. */
interface GroupPhotos {
    readonly media: readonly ListingPhotoRow[];
    readonly maxPhotos: number | null;
}

/** The maximum in the shape the photo editor reads. */
function toAllowance({ media, maxPhotos }: GroupPhotos): PhotoAllowance {
    const base = {
        limitKey: 'max_photos_per_unit',
        source: 'EFFECTIVE_SET',
        used: media.length,
        hiddenCount: 0,
        // The cover of a group is its first photo: there is no cover to choose.
        coverAllowed: false,
        breakdown: null
    } as const;
    if (maxPhotos === null) return { ...base, status: 'UNLIMITED', cap: null };
    if (maxPhotos === 0) return { ...base, status: 'NONE', cap: 0 };
    return { ...base, status: 'LIMITED', cap: maxPhotos };
}

/** Whether a row holds what a text edit asked for. */
function holdsText({
    row,
    body
}: {
    readonly row: ListingPhotoRow;
    readonly body: Parameters<ListingPhotoApi['updateMedia']>[0]['body'];
}): boolean {
    const read = (value: unknown): string =>
        value && typeof value === 'object'
            ? JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
            : String(value ?? '');
    return Object.entries(body).every(
        ([field, value]) =>
            value === undefined || read(row[field as keyof ListingPhotoRow]) === read(value)
    );
}

/**
 * Builds the photo API of one group. The `id` each operation gets is the one of the listing.
 *
 * @param input.groupId - The group
 * @param input.unitNoun - The word the listing uses for its units
 * @param input.locale - Page locale
 * @param input.events - See {@link UnitGroupPhotoEvents}
 */
export function createUnitGroupPhotoApi({
    groupId,
    unitNoun,
    locale,
    events
}: {
    readonly groupId: string;
    readonly unitNoun: UnitNoun;
    readonly locale: SupportedLocale;
    readonly events: UnitGroupPhotoEvents;
}): ListingPhotoApi {
    const { t } = createTranslations(locale);
    const words = readUnitWords({ unitNoun, t });
    /** The editor asks for the photos and for the maximum at once: one read answers both. */
    let reading: Promise<ApiResult<GroupPhotos>> | null = null;
    /** The rows on the screen: the route of the order answers only ids. */
    let known: readonly ListingPhotoRow[] = [];

    function read(accommodationId: string): Promise<ApiResult<GroupPhotos>> {
        if (reading) return reading;
        const current = unitsApi
            .listPhotos({ accommodationId, groupId })
            .then((result): ApiResult<GroupPhotos> => {
                if (!result.ok) return result;
                const { media, maxPhotos } = result.data;
                const rows = media.map((row) => toListingPhotoRow(row as never));
                return { ok: true, data: { media: rows, maxPhotos } };
            })
            .finally(() => {
                if (reading === current) reading = null;
            });
        reading = current;
        return current;
    }

    /** An error that shows this text as it is. */
    const told = (key: string): ApiError => ({
        status: 409,
        message: t(`${ROOT}.${key}`, undefined, { nouns: words.nouns })
    });

    /**
     * Makes one change. Without an answer it looks at the photos: `find` tells what the change
     * left there, or `undefined` when it is not there.
     */
    async function write<T>({
        accommodationId,
        send,
        find
    }: {
        readonly accommodationId: string;
        readonly send: () => Promise<ApiResult<T>>;
        readonly find: (rows: readonly ListingPhotoRow[]) => T | undefined;
    }): Promise<ApiResult<T> | { readonly ok: false; readonly error: ApiError; lost: true }> {
        reading = null;
        const result = await send();
        // A read that began before the change does not know about it.
        reading = null;
        if (result.ok) return result;
        const { error } = result;
        if (!mayHaveHappened(error) && error.status !== 404) return result;

        const now = await read(accommodationId);
        const found = now.ok ? find(now.data.media) : undefined;
        if (found !== undefined) return { ok: true, data: found };
        const isLost = mayHaveHappened(error) && (!now.ok || mayStillHappen(error));
        return isLost ? { ok: false, error, lost: true } : result;
    }

    const isLost = (result: object): boolean => 'lost' in result;
    const refuse = (error: ApiError): { readonly ok: false; readonly error: ApiError } => {
        events.onFailed();
        return { ok: false, error };
    };
    /** A group has no cover of its own to set, and nothing on its page offers one. */
    const noCover = async (): Promise<{ readonly ok: false; readonly error: ApiError }> => ({
        ok: false,
        error: { status: 400, code: 'UNIT_PHOTO_CANNOT_BE_COVER', message: '' }
    });

    return {
        vertical: 'accommodation',
        listMedia: async ({ id }) => {
            const result = await read(id);
            if (!result.ok) return result;
            known = result.data.media;
            return { ok: true, data: { media: known } };
        },
        getAllowance: async ({ id }) => {
            const result = await read(id);
            return result.ok ? { ok: true, data: toAllowance(result.data) } : result;
        },
        uploadImage: async ({ file, listingId, onProgress }) => {
            try {
                return await uploadEntityImage({
                    file,
                    entityType: 'accommodation',
                    entityId: listingId,
                    role: 'gallery',
                    unitGroupId: groupId,
                    onProgress
                });
            } catch (error) {
                events.onFailed();
                throw error;
            }
        },
        addMedia: async ({ id, body: { url, publicId } }) => {
            const result = await write({
                accommodationId: id,
                send: async () => {
                    const added = await unitsApi.addPhoto({
                        accommodationId: id,
                        groupId,
                        photo: { url, ...(publicId === undefined ? {} : { publicId }) }
                    });
                    return added.ok
                        ? {
                              ok: true,
                              data: { media: toListingPhotoRow(added.data.media as never) }
                          }
                        : added;
                },
                find: (rows) => {
                    const media = rows.find((row) => row.url === url);
                    return media && { media };
                }
            });
            if (result.ok) {
                known = [...known, result.data.media];
                return result;
            }
            if (!isLost(result)) return refuse(result.error);
            events.onFailed();
            throw new UnconfirmedPhotoError(t(`${ROOT}.unconfirmedAdd`));
        },
        removeMedia: async ({ id, mediaId }) => {
            const result = await write<Record<string, unknown>>({
                accommodationId: id,
                send: () => accommodationMediaApi.removeMedia({ id, mediaId }),
                find: (rows) => (rows.some((row) => row.id === mediaId) ? undefined : {})
            });
            if (result.ok) {
                known = known.filter((row) => row.id !== mediaId);
                events.onSaved('removed');
                return result;
            }
            const { error } = result;
            if (isLost(result)) return refuse(told('unconfirmed'));
            return refuse(
                (error.reason ?? error.code) === 'PUBLISHED_UNIT_REQUIREMENT'
                    ? told(`last.${words.gender}`)
                    : error
            );
        },
        reorderMedia: async ({ id, orderedIds }) => {
            const result = await write<{ readonly media: readonly ListingPhotoRow[] }>({
                accommodationId: id,
                send: async () => {
                    const saved = await unitsApi.reorderPhotos({
                        accommodationId: id,
                        groupId,
                        mediaIds: orderedIds
                    });
                    if (!saved.ok) return saved;
                    const media = orderedIds.flatMap(
                        (mediaId) => known.find((row) => row.id === mediaId) ?? []
                    );
                    return { ok: true, data: { media } };
                },
                find: (rows) =>
                    rows.map((row) => row.id).join() === orderedIds.join()
                        ? { media: rows }
                        : undefined
            });
            if (result.ok) {
                known = result.data.media;
                events.onSaved('order');
                return result;
            }
            if (isLost(result)) return refuse(told('unconfirmed'));
            const isOldList = result.error.code === 'VALIDATION_ERROR';
            return refuse(isOldList ? told('changed') : result.error);
        },
        updateMedia: async ({ id, mediaId, body }) => {
            const result = await write({
                accommodationId: id,
                send: async () => {
                    const saved = await accommodationMediaApi.updateMedia({ id, mediaId, body });
                    return saved.ok
                        ? { ok: true, data: { media: toListingPhotoRow(saved.data.media) } }
                        : saved;
                },
                find: (rows) => {
                    const media = rows.find((row) => row.id === mediaId);
                    return media && holdsText({ row: media, body }) ? { media } : undefined;
                }
            });
            if (!result.ok) {
                // The photo stays as it was, with what was typed: nothing to read again.
                return { ok: false, error: isLost(result) ? told('unconfirmed') : result.error };
            }
            const { media } = result.data;
            known = known.map((row) => (row.id === mediaId ? media : row));
            events.onSaved('text');
            return result;
        },
        addFeaturedMedia: noCover,
        setFeaturedMedia: noCover
    };
}
