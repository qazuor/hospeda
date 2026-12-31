/**
 * Integration tests: staff reads a thread without marking it read (owner decision, 29/12/2026).
 *
 * GET /api/v1/admin/conversations/:id used to stamp `lastReadAtByOwner` for any
 * admin actor, so staff opening an owner's thread cleared the owner's unread
 * badge and cancelled their notification. A VIEW_ANY read is now a pure read;
 * the owner reading their own thread still marks it.
 */

import { randomUUID } from 'node:crypto';
import { conversations, eq, getDb } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

/** Inserts one conversation holding a guest message its owner never read. */
async function seedUnread(accommodationId: string): Promise<string> {
    const at = new Date('2026-01-01T00:00:00Z');
    const [row] = await getDb()
        .insert(conversations)
        .values({
            accommodationId,
            anonymousName: 'Unread Guest',
            anonymousEmail: `thread-read-${randomUUID()}@example.test`,
            anonymousEmailVerified: true,
            status: 'PENDING_OWNER',
            lastActivityAt: at,
            lastGuestMessageAt: at
        })
        .returning({ id: conversations.id });
    if (!row) throw new Error('conversation insert returned no row');
    return row.id;
}

/** The owner-side read stamp of a conversation. */
async function ownerReadAt(conversationId: string): Promise<Date | null> {
    const [row] = await getDb()
        .select({ at: conversations.lastReadAtByOwner })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
    return row?.at ?? null;
}

describe('admin thread read marking', () => {
    let app: ReturnType<typeof initApp>;
    let accommodation: SeededPublicAccommodation;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        accommodation = await seedPublicAccommodation();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const openThread = async (conversationId: string, headers: Record<string, string>) => {
        const res = await app.request(`/api/v1/admin/conversations/${conversationId}`, {
            method: 'GET',
            headers
        });
        expect(res.status).toBe(200);
    };

    it('leaves the thread unread for the owner when staff opens it', async () => {
        // Arrange
        const conversationId = await seedUnread(accommodation.id);
        const staff = await createMockActorUser({ label: 'thread-read-staff' });
        const staffHeaders = buildMockActorHeaders({
            actorId: staff.id,
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.CONVERSATION_VIEW_OWN,
                PermissionEnum.CONVERSATION_VIEW_ANY,
                PermissionEnum.CONVERSATION_VIEW_ALL
            ]
        });

        // Act
        await openThread(conversationId, staffHeaders);

        // Assert
        expect(await ownerReadAt(conversationId)).toBeNull();
    });

    it('still marks the thread read when its owner opens it', async () => {
        // Arrange
        const conversationId = await seedUnread(accommodation.id);
        const ownerHeaders = buildMockActorHeaders({
            actorId: accommodation.ownerId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.CONVERSATION_VIEW_OWN]
        });

        // Act
        await openThread(conversationId, ownerHeaders);

        // Assert
        expect(await ownerReadAt(conversationId)).not.toBeNull();
    });
});
