/**
 * @file common-area-save.ts
 * @description Saving a common area and its photos (HOS-55). A write that got no answer is looked
 * up on the server before saying anything, and what was already saved is not written again.
 */

import type {
    CommonAreaInput,
    CommonAreaPatch,
    OwnerCommonArea,
    OwnerCommonAreas
} from '@repo/schemas';
import { commonAreasApi } from '@/lib/api/common-area-endpoints';
import type { ApiError } from '@/lib/api/types';
import { mayHaveHappened, mayStillHappen } from './unit-write-outcome';

/** An area with the ids of its photos. */
export type ListedCommonArea = OwnerCommonAreas['commonAreas'][number];

const FIELDS = ['kind', 'name', 'description', 'schedule', 'isPaidExtra'] as const;
type Field = (typeof FIELDS)[number];

/** What one open form knows about what the server has. It lives as long as the form. */
export interface AreaDraft {
    /** `null` until the area exists. */
    areaId: string | null;
    /** The area as the server last told it. */
    saved: OwnerCommonArea | null;
    /** The photos the server last told the area has. */
    photoIds: readonly string[];
    /** Sent at least once: a lost answer may have saved it, so it is sent again. */
    readonly sent: Set<Field>;
    /** The areas there were before the first creation nobody answered. */
    known: readonly string[];
    /** A creation nobody answered, which the server may still make. */
    lost: CommonAreaInput | null;
}

/** Starts the draft of a form. `null` for a new area. */
export function startAreaDraft(area: ListedCommonArea | null): AreaDraft {
    return {
        areaId: area?.id ?? null,
        saved: area,
        photoIds: area?.mediaIds ?? [],
        sent: new Set(),
        known: [],
        lost: null
    };
}

/** How a save ended. `areaSaved` tells that only photos are missing. */
export type AreaSaveResult =
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly kind:
              | 'listUnread'
              | 'unconfirmed'
              | 'notSaved'
              | 'refused'
              | 'gone'
              | 'photos'
              | 'photosUnconfirmed';
          readonly error?: ApiError;
      };

/** Whether an area has the values that were sent. An empty text is saved as none. */
function holds(area: OwnerCommonArea, values: CommonAreaPatch | CommonAreaInput): boolean {
    return Object.entries(values).every(
        ([field, value]) => (area[field as Field] ?? '') === (value ?? '')
    );
}

/** What differs from the saved area, plus what was already sent once. */
export function changedFields({
    values,
    draft
}: {
    readonly values: CommonAreaInput;
    readonly draft: Pick<AreaDraft, 'saved' | 'sent'>;
}): CommonAreaPatch {
    const { saved, sent } = draft;
    if (!saved) return {};
    const entries = FIELDS.filter(
        (field) => (values[field] ?? '') !== (saved[field] ?? '') || sent.has(field)
    ).map((field) => [field, (values[field] ?? '') === '' ? null : values[field]] as const);
    return Object.fromEntries(entries);
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((id) => b.includes(id));

/** The areas the server has, or `null` when they cannot be read. */
async function readAreas(accommodationId: string): Promise<readonly ListedCommonArea[] | null> {
    const result = await commonAreasApi.list({ accommodationId });
    return result.ok ? result.data.commonAreas : null;
}

function adopt(draft: AreaDraft, area: OwnerCommonArea, photoIds: readonly string[]): void {
    draft.areaId = area.id;
    draft.saved = area;
    draft.photoIds = photoIds;
    draft.lost = null;
}

/** Adopts the area a lost creation left, when it is among these. */
function adoptLost(draft: AreaDraft, areas: readonly ListedCommonArea[]): boolean {
    const { lost, known } = draft;
    if (!lost) return false;
    const made = areas.find(
        (area) =>
            !known.includes(area.id) && holds(area, { description: '', schedule: '', ...lost })
    );
    if (made) adopt(draft, made, made.mediaIds);
    return made !== undefined;
}

/** Creates the area, unless a creation that got no answer already did. `null` when it exists. */
async function ensureArea({
    accommodationId,
    draft,
    values
}: {
    readonly accommodationId: string;
    readonly draft: AreaDraft;
    readonly values: CommonAreaInput;
}): Promise<AreaSaveResult | null> {
    if (draft.areaId !== null) return null;
    // The list on the screen may be old: what another tab added must not pass for this area.
    const before = await readAreas(accommodationId);
    if (!before) return { ok: false, kind: draft.lost ? 'unconfirmed' : 'listUnread' };
    if (adoptLost(draft, before)) return null;
    if (!draft.lost) draft.known = before.map(({ id }) => id);

    const result = await commonAreasApi.create({ accommodationId, data: values });
    if (result.ok) {
        adopt(draft, result.data, []);
        return null;
    }
    const { error } = result;
    if (!mayHaveHappened(error)) return { ok: false, kind: 'refused', error };
    draft.lost = values;
    const after = await readAreas(accommodationId);
    if (after && adoptLost(draft, after)) return null;
    if (after && !mayStillHappen(error)) {
        draft.lost = null;
        return { ok: false, kind: 'notSaved', error };
    }
    return { ok: false, kind: 'unconfirmed', error };
}

/** Saves the fields of an existing area. `null` when they are saved. */
async function saveFields({
    accommodationId,
    draft,
    values
}: {
    readonly accommodationId: string;
    readonly draft: AreaDraft;
    readonly values: CommonAreaInput;
}): Promise<AreaSaveResult | null> {
    const areaId = draft.areaId as string;
    const changes = changedFields({ values, draft });
    if (Object.keys(changes).length === 0) return null;
    for (const field of Object.keys(changes)) draft.sent.add(field as Field);

    const result = await commonAreasApi.patch({ accommodationId, areaId, changes });
    if (result.ok) {
        draft.saved = result.data;
        return null;
    }
    const { error } = result;
    if (error.status === 404) return { ok: false, kind: 'gone', error };
    if (!mayHaveHappened(error)) return { ok: false, kind: 'refused', error };
    const areas = await readAreas(accommodationId);
    if (!areas) return { ok: false, kind: 'unconfirmed', error };
    const now = areas.find(({ id }) => id === areaId);
    if (!now) return { ok: false, kind: 'gone', error };
    if (holds(now, changes)) {
        draft.saved = now;
        return null;
    }
    return { ok: false, kind: mayStillHappen(error) ? 'unconfirmed' : 'notSaved', error };
}

/** Puts the chosen photos in the area and takes the others off, one at a time. */
async function savePhotos({
    accommodationId,
    draft,
    photoIds
}: {
    readonly accommodationId: string;
    readonly draft: AreaDraft;
    readonly photoIds: readonly string[];
}): Promise<AreaSaveResult> {
    const areaId = draft.areaId as string;
    const changes = [
        ...photoIds.filter((id) => !draft.photoIds.includes(id)).map((id) => [id, areaId] as const),
        ...draft.photoIds.filter((id) => !photoIds.includes(id)).map((id) => [id, null] as const)
    ];
    // Another tab may have moved a photo: taking it off must not strip it from its new area.
    let isRead = false;
    for (const [mediaId, target] of changes) {
        if (target === null && !isRead) {
            const areas = await readAreas(accommodationId);
            if (!areas) return { ok: false, kind: 'photos' };
            const now = areas.find(({ id }) => id === areaId);
            if (!now) return { ok: false, kind: 'gone' };
            draft.photoIds = draft.photoIds.filter((id) => now.mediaIds.includes(id));
            isRead = true;
        }
        if (target === null && !draft.photoIds.includes(mediaId)) continue;
        const result = await commonAreasApi.setPhotoArea({
            accommodationId,
            mediaId,
            areaId: target
        });
        const isIn = target !== null;
        if (result.ok) {
            draft.photoIds = isIn
                ? [...draft.photoIds, mediaId]
                : draft.photoIds.filter((id) => id !== mediaId);
            continue;
        }
        const { error } = result;
        const areas = await readAreas(accommodationId);
        const now = areas?.find(({ id }) => id === areaId);
        if (areas && !now) return { ok: false, kind: 'gone', error };
        if (now) {
            // Only the photos this form knows: one another tab put here is not ours to take off.
            draft.photoIds = now.mediaIds.filter(
                (id) => draft.photoIds.includes(id) || photoIds.includes(id)
            );
            if (sameIds(now.mediaIds, photoIds)) return { ok: true };
            if (now.mediaIds.includes(mediaId) === isIn) continue;
        }
        const isUnknown = mayHaveHappened(error) && (!now || mayStillHappen(error));
        return { ok: false, kind: isUnknown ? 'photosUnconfirmed' : 'photos', error };
    }
    return { ok: true };
}

/**
 * Saves an area: creates or edits it, then its photos.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.draft - What this form knows of the server; updated with what gets saved
 * @param input.values - The form, already validated
 * @param input.photoIds - The photos the area has to end with
 */
export async function saveCommonArea({
    accommodationId,
    draft,
    values,
    photoIds
}: {
    readonly accommodationId: string;
    readonly draft: AreaDraft;
    readonly values: CommonAreaInput;
    readonly photoIds: readonly string[];
}): Promise<AreaSaveResult> {
    const refusedCreate = await ensureArea({ accommodationId, draft, values });
    if (refusedCreate) return refusedCreate;
    const refusedFields = await saveFields({ accommodationId, draft, values });
    if (refusedFields) return refusedFields;
    return savePhotos({ accommodationId, draft, photoIds });
}

/** How a deletion ended. `unconfirmed` is the only one where nobody knows. */
export async function deleteCommonArea({
    accommodationId,
    areaId
}: {
    readonly accommodationId: string;
    readonly areaId: string;
}): Promise<
    | { readonly kind: 'deleted' }
    | { readonly kind: 'unconfirmed' }
    | { readonly kind: 'refused'; readonly error: ApiError }
> {
    const result = await commonAreasApi.remove({ accommodationId, areaId });
    // An area that is not there any more is a deleted area.
    if (result.ok || result.error.status === 404) return { kind: 'deleted' };
    const { error } = result;
    if (!mayHaveHappened(error)) return { kind: 'refused', error };
    const areas = await readAreas(accommodationId);
    if (areas && !areas.some(({ id }) => id === areaId)) return { kind: 'deleted' };
    return areas && !mayStillHappen(error) ? { kind: 'refused', error } : { kind: 'unconfirmed' };
}
