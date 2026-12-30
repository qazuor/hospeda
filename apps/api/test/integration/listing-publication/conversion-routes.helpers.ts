/** What the suites that convert listings over HTTP share (HOS-4054). */
import { accommodations, eq, featureFlags, getDb } from '@repo/db';
import {
    ACCOMMODATION_FAMILIES_FLAG_KEY,
    type ConversionPlan,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { clearFeatureFlagCache } from '@repo/service-core';
import type { initApp } from '../../../src/app';
import { actorHeaders } from './publication-routes.helpers';

type App = ReturnType<typeof initApp>;

/** An answer of the API. */
export interface Answer {
    readonly status: number;
    readonly data: Record<string, unknown> & { readonly id: string; readonly planHash: string };
    readonly error?: { code: string; message: string; reason?: string; details?: unknown };
}

async function answerOf(response: Response): Promise<Answer> {
    const { data, error } = (await response.json()) as Omit<Answer, 'status'>;
    return { status: response.status, data, error };
}

/** Calls the conversion routes of the admin. */
export async function callAdmin(
    app: App,
    adminId: string,
    method: string,
    path = '',
    body?: unknown,
    permissions = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCOMMODATION_CONVERT]
): Promise<Answer> {
    return answerOf(
        await app.request(`/api/v1/admin/accommodations/conversions${path}`, {
            method,
            headers: actorHeaders({ id: adminId, role: RoleEnum.ADMIN, permissions }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
    );
}

/** Calls the conversion routes of an owner. */
export async function callOwner(
    app: App,
    ownerId: string,
    method: string,
    path: string,
    body?: unknown
): Promise<Answer> {
    return answerOf(
        await app.request(`/api/v1/protected/accommodations/${path}`, {
            method,
            headers: actorHeaders({ id: ownerId, permissions: [] }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
    );
}

/** Turns complexes and hotels on or off, for everybody. */
export async function setFamiliesFlag(enabled: boolean): Promise<void> {
    const db = getDb();
    await db.delete(featureFlags).where(eq(featureFlags.key, ACCOMMODATION_FAMILIES_FLAG_KEY));
    await db.insert(featureFlags).values({
        key: ACCOMMODATION_FAMILIES_FLAG_KEY,
        description: 'Complexes and hotels',
        enabled
    });
    clearFeatureFlagCache();
}

/** Puts every listing of an owner at one address of one destination, as a merge needs. */
export async function atOneAddress(ownerId: string): Promise<void> {
    const db = getDb();
    const ofOwner = eq(accommodations.ownerId, ownerId);
    const [first] = await db
        .select({ destinationId: accommodations.destinationId })
        .from(accommodations)
        .where(ofOwner);
    await db
        .update(accommodations)
        .set({
            destinationId: first?.destinationId,
            location: { street: 'San Martin', number: '100' } as never
        })
        .where(ofOwner);
}

/** Completes a proposal: the photos of the listing that are not its cover go to its group. */
export function completePlan(proposal: unknown): ConversionPlan {
    const plan = proposal as ConversionPlan;
    const [group] = plan.groups;
    return {
        ...plan,
        photos: plan.photos.map((photo) =>
            photo.photoId === plan.coverPhotoId || photo.destination === 'GROUP'
                ? photo
                : { destination: 'GROUP', photoId: photo.photoId, groupId: group?.id ?? '' }
        )
    };
}
