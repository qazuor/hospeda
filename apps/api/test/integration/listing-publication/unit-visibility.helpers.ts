/** What the suites that choose units over HTTP share (HOS-4483). */
import { accommodationUnits, asc, domainEventModel, eq, getDb, sql } from '@repo/db';
import { LimitKeyEnum, PermissionEnum, type RoleEnum } from '@repo/schemas';
import type { initApp } from '../../../src/app';
import { actorHeaders } from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

/** The units an owner of these suites may publish. */
export const UNIT_LIMIT = 3;

/** An owner of complexes with {@link UNIT_LIMIT} units, who may edit and publish. */
export const unitOwner = (): Promise<string> =>
    ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: UNIT_LIMIT }, 'COMPLEX', [
        'publish_accommodations',
        'edit_accommodation_info'
    ]);

interface CallingActor {
    readonly id: string;
    readonly role?: RoleEnum;
    readonly permissions?: readonly PermissionEnum[];
}

/** Calls the owner's routes of the accommodations as somebody. */
export async function callAs(
    app: ReturnType<typeof initApp>,
    actor: CallingActor,
    method: string,
    path: string,
    body?: unknown
) {
    const response = await app.request(`/api/v1/protected/accommodations/${path}`, {
        method,
        headers: actorHeaders({
            permissions: [
                PermissionEnum.ACCOMMODATION_UPDATE_OWN,
                PermissionEnum.ACCOMMODATION_VIEW_OWN
            ],
            ...actor
        }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const { data, error } = (await response.json()) as {
        data?: Record<string, unknown>;
        error?: { code: string; message: string; reason?: string; details?: unknown };
    };
    return { status: response.status, data, error };
}
/** The ids of the published units of a listing, in order. */
export async function publishedOf(listingId: string): Promise<string[]> {
    const units = await getDb()
        .select()
        .from(accommodationUnits)
        .where(eq(accommodationUnits.accommodationId, listingId))
        .orderBy(asc(accommodationUnits.sortOrder));
    return units.filter(({ status }) => status === 'PUBLISHED').map(({ id }) => id);
}

/** How many connections of this database wait for a lock. */
export async function countWaiting(): Promise<number> {
    const { rows } = await getDb().execute<{ n: number }>(
        sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`
    );
    return rows[0]?.n ?? 0;
}

/** The edits registered for a listing, oldest first. */
export const editsOf = async (entityId: string) =>
    (await domainEventModel.findByEntity({ entityType: 'accommodation', entityId }))
        .filter(({ eventType }) => eventType === 'listing.edited')
        .map(({ actorType, actorId, changes }) => ({
            actorType,
            actorId,
            fields: changes.map(({ field }) => field)
        }));
