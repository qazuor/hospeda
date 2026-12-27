/**
 * HOS-3882 (F1.9): saving the website of a user from the admin panel lands in
 * `profile.website`, and clearing it travels as `null` so the merged JSONB
 * column really deletes it. `bio` and `avatar` — the keys the merge must not
 * lose — survive both saves.
 */
import { getDb, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const BASE = '/api/v1/admin/users';
const ACTOR_PERMISSIONS: ReadonlyArray<PermissionEnum> = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.USER_READ_ALL,
    PermissionEnum.MANAGE_USERS,
    PermissionEnum.USER_UPDATE_ANY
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

describe('HOS-3882 admin profile.website round trip', () => {
    let app: ReturnType<typeof initApp>;
    let userId: string;
    let actorUserId: string;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp();

        // The mock actor id becomes `updated_by_id` on the PUT, which carries a
        // FK to `users` — so the actor must be a real row.
        const [actor] = await getDb()
            .insert(users)
            .values({
                email: `hos3882-actor-${crypto.randomUUID()}@example.test`,
                displayName: 'HOS-3882 actor',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            })
            .returning({ id: users.id });
        if (!actor) throw new Error('Expected actor fixture');
        actorUserId = actor.id;

        const [row] = await getDb()
            .insert(users)
            .values({
                email: `hos3882-website-${crypto.randomUUID()}@example.test`,
                displayName: 'HOS-3882 website fixture',
                emailVerified: true,
                lifecycleState: 'ACTIVE',
                profile: {
                    bio: 'Bio original del usuario de prueba',
                    avatar: 'https://example.test/avatar.png',
                    website: 'https://old.example.test'
                }
            })
            .returning({ id: users.id });
        if (!row) throw new Error('Expected user fixture');
        userId = row.id;
    });

    afterAll(async () => {
        if (userId) {
            await getDb().delete(users).where(eq(users.id, userId));
        }
        if (actorUserId) {
            await getDb().delete(users).where(eq(users.id, actorUserId));
        }
        await testDb.teardown();
    });

    async function readProfile(): Promise<{
        website?: string | null;
        bio?: string | null;
        avatar?: string | null;
    }> {
        const res = await app.request(`${BASE}/${userId}`, {
            headers: actorHeaders(actorUserId)
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        return body.data?.profile ?? {};
    }

    async function saveProfile(profile: unknown): Promise<void> {
        const res = await app.request(`${BASE}/${userId}`, {
            method: 'PUT',
            headers: actorHeaders(actorUserId),
            body: JSON.stringify({ profile })
        });
        expect(res.status).toBe(200);
    }

    it('saves the website into profile.website and keeps bio and avatar', async () => {
        await saveProfile({ website: 'https://nueva.example.test' });

        const profile = await readProfile();
        expect(profile.website).toBe('https://nueva.example.test');
        expect(profile.bio).toBe('Bio original del usuario de prueba');
        expect(profile.avatar).toBe('https://example.test/avatar.png');
    });

    it('clears the website with null and keeps bio and avatar', async () => {
        await saveProfile({ website: null });

        const profile = await readProfile();
        expect(profile.website).toBeNull();
        expect(profile.bio).toBe('Bio original del usuario de prueba');
        expect(profile.avatar).toBe('https://example.test/avatar.png');
    });
});
