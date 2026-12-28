/**
 * HOS-3888 (F1.17): clearing the description of an event organizer really
 * clears it. Two defects combined to make it impossible:
 *
 *  - the service normalizer dropped `description: null` from the payload, so
 *    an explicit clear was read as "no change" and the old text survived;
 *  - the admin form sent `""` (rejected by the schema's min(10)) instead of
 *    `null`.
 *
 * This file drives the API half end to end: PATCH with `null` clears the
 * stored description, PATCH without the key leaves it untouched, and the
 * re-read comes back through the real admin detail route.
 */
import { eventOrganizers, getDb, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const BASE = '/api/v1/admin/event-organizers';
const ACTOR_PERMISSIONS: ReadonlyArray<PermissionEnum> = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.EVENT_ORGANIZER_VIEW,
    PermissionEnum.EVENT_ORGANIZER_UPDATE,
    // The service-layer gate (_canUpdate) requires the MANAGE permission.
    PermissionEnum.EVENT_ORGANIZER_MANAGE
];

function actorHeaders(actorId: string): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        'x-mock-actor-id': actorId,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(ACTOR_PERMISSIONS)
    };
}

describe('HOS-3888 clearing an organizer description', () => {
    let app: ReturnType<typeof initApp>;
    let organizerId: string;
    let actorUserId: string;
    const uid = crypto.randomUUID().slice(0, 8);

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp();

        // The mock actor id lands on `updated_by_id` (FK to users), so the
        // actor must be a real row.
        const [actor] = await getDb()
            .insert(users)
            .values({
                email: `hos3888-actor-${uid}@example.test`,
                displayName: 'HOS-3888 actor',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            })
            .returning({ id: users.id });
        if (!actor) throw new Error('Expected actor fixture');
        actorUserId = actor.id;

        const [row] = await getDb()
            .insert(eventOrganizers)
            .values({
                name: 'Organizador HOS-3888',
                slug: `hos3888-${uid}`,
                description: 'Descripcion original suficientemente larga',
                updatedById: actor.id
            })
            .returning({ id: eventOrganizers.id });
        if (!row) throw new Error('Expected organizer fixture');
        organizerId = row.id;
    });

    afterAll(async () => {
        if (organizerId) {
            await getDb().delete(eventOrganizers).where(eq(eventOrganizers.id, organizerId));
        }
        if (actorUserId) {
            await getDb().delete(users).where(eq(users.id, actorUserId));
        }
        await testDb.teardown();
    });

    async function readDescription(): Promise<string | null> {
        const res = await app.request(`${BASE}/${organizerId}`, {
            headers: actorHeaders(actorUserId)
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data?: { description?: string | null };
        };
        return body.data?.description ?? null;
    }

    async function patch(body: Record<string, unknown>): Promise<number> {
        const res = await app.request(`${BASE}/${organizerId}`, {
            method: 'PATCH',
            headers: actorHeaders(actorUserId),
            body: JSON.stringify(body)
        });
        return res.status;
    }

    it('clears the description with an explicit null and the re-read is empty', async () => {
        expect(await patch({ description: null })).toBe(200);
        await expect(readDescription()).resolves.toBeNull();
    });

    it('a PATCH without the description key leaves the stored value untouched', async () => {
        // Re-set a description first so the omission has something to preserve.
        expect(await patch({ description: 'Descripcion restaurada para la omision' })).toBe(200);
        await expect(readDescription()).resolves.toBe('Descripcion restaurada para la omision');

        expect(await patch({ name: 'Organizador HOS-3888 renombrado' })).toBe(200);
        await expect(readDescription()).resolves.toBe('Descripcion restaurada para la omision');
    });
});
