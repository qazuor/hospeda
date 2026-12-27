/**
 * Integration tests for the guest email search of the admin conversations
 * list (HOS-3951, AC-F1-9.3; review rounds 2 and 3).
 *
 * Runs the real app against the ephemeral integration database. The admin
 * inbox must find conversations by part or the whole of the guest email —
 * both an anonymous guest's `anonymous_email` and a registered guest's
 * `users.email` — while the name search keeps working. The host inbox must
 * NOT search by email: a host typing an email address sees an empty page,
 * because guest email identities stay private from hosts.
 *
 * Review round 3 (HOS-4500 / I1):
 *   - Email search on the admin route requires the VIEW_ALL scope: an actor
 *     holding only CONVERSATION_VIEW_OWN is a host-inbox-shaped actor and
 *     must not search by email there either. The panel-side access control
 *     for that gap is HOS-4499, out of scope here.
 *   - The suite no longer needs LOG_LEVEL=warn: the logger's redactor is now
 *     cycle- and depth-safe, so the DEBUG query log of
 *     `conversationOwnerScope` (a circular Drizzle SQL object) cannot
 *     overflow the stack and turn a healthy request into a 400.
 *
 * Endpoints:
 *   GET /api/v1/admin/conversations
 *   GET /api/v1/protected/conversations/owner
 */

import { conversations, eq, getDb, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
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

const ADMIN_URL = '/api/v1/admin/conversations';
const OWNER_URL = '/api/v1/protected/conversations/owner';

const ANON_EMAIL = 'juana-inbox-search@example.test';
const ANON_NAME = 'Pedro Gomez';

describe('conversation guest email search (HOS-3951)', () => {
    let app: ReturnType<typeof initApp>;
    let accommodation: SeededPublicAccommodation;
    let adminHeaders: Record<string, string>;
    let ownerHeaders: Record<string, string>;
    let registeredEmail: string;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        accommodation = await seedPublicAccommodation();

        const admin = await createMockActorUser({ label: 'conv-search-admin' });
        adminHeaders = buildMockActorHeaders({
            actorId: admin.id,
            role: RoleEnum.ADMIN,
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCESS_API_ADMIN,
                PermissionEnum.CONVERSATION_VIEW_ALL
            ]
        });

        const registeredGuest = await createMockActorUser({ label: 'conv-search-guest' });
        registeredEmail = `martina-inbox-search-${registeredGuest.id.slice(0, 8)}@example.test`;
        await getDb()
            .update(users)
            .set({ email: registeredEmail })
            .where(eq(users.id, registeredGuest.id));

        ownerHeaders = buildMockActorHeaders({
            actorId: accommodation.ownerId,
            permissions: [PermissionEnum.CONVERSATION_VIEW_OWN]
        });

        await getDb()
            .insert(conversations)
            .values([
                {
                    accommodationId: accommodation.id,
                    anonymousName: ANON_NAME,
                    anonymousEmail: ANON_EMAIL,
                    anonymousEmailVerified: true,
                    status: 'OPEN',
                    lastActivityAt: new Date('2026-01-01T00:00:00Z')
                },
                {
                    accommodationId: accommodation.id,
                    userId: registeredGuest.id,
                    status: 'OPEN',
                    lastActivityAt: new Date('2026-01-02T00:00:00Z')
                }
            ]);
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const adminIds = async (search: string) => {
        const res = await app.request(`${ADMIN_URL}?search=${encodeURIComponent(search)}`, {
            method: 'GET',
            headers: adminHeaders
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ id: string }>; pagination: { total: number } };
        };
        return body.data.items.map((item) => item.id);
    };

    const ownerIds = async (search?: string) => {
        const suffix = search ? `&search=${encodeURIComponent(search)}` : '';
        const res = await app.request(`${OWNER_URL}?pageSize=50${suffix}`, {
            method: 'GET',
            headers: ownerHeaders
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ id: string }>; pagination: { total: number } };
        };
        return body.data.items.map((item) => item.id);
    };

    describe('admin panel searches guest emails', () => {
        it('finds an anonymous conversation by a partial email', async () => {
            const ids = await adminIds('juana-inbox-se');
            expect(ids).toHaveLength(1);
        });

        it('finds an anonymous conversation by the full email', async () => {
            const ids = await adminIds(ANON_EMAIL);
            expect(ids).toHaveLength(1);
        });

        it('finds a registered conversation by a partial email', async () => {
            const ids = await adminIds('martina-inbox-search');
            expect(ids).toHaveLength(1);
        });

        it('finds a registered conversation by the full email', async () => {
            const ids = await adminIds(registeredEmail);
            expect(ids).toHaveLength(1);
        });

        it('does not match an email fragment against unrelated rows', async () => {
            const ids = await adminIds('nobody-inbox-search@nowhere.test');
            expect(ids).toHaveLength(0);
        });

        it('still finds guests by name while the email search is on', async () => {
            const ids = await adminIds('Pedro Gomez');
            expect(ids).toHaveLength(1);
        });
    });

    describe('host inbox never searches by email', () => {
        it('shows both conversations without a search term', async () => {
            const ids = await ownerIds();
            expect(ids).toHaveLength(2);
        });

        it('finds nothing by a partial anonymous email', async () => {
            const ids = await ownerIds('juana-inbox-se');
            expect(ids).toHaveLength(0);
        });

        it('finds nothing by the full anonymous email', async () => {
            const ids = await ownerIds(ANON_EMAIL);
            expect(ids).toHaveLength(0);
        });

        it('finds nothing by a partial registered email', async () => {
            const ids = await ownerIds('martina-inbox-search');
            expect(ids).toHaveLength(0);
        });

        it('finds nothing by the full registered email', async () => {
            const ids = await ownerIds(registeredEmail);
            expect(ids).toHaveLength(0);
        });

        it('still finds the anonymous guest by name', async () => {
            const ids = await ownerIds('Pedro');
            expect(ids).toHaveLength(1);
        });
    });

    describe('admin-route email search needs the view-all scope (round 3, I1)', () => {
        it('a VIEW_OWN-only actor cannot search the admin route by email, but still finds by name', async () => {
            // This actor owns the seeded accommodation, can enter the panel (HOS-4499)
            // and has only CONVERSATION_VIEW_OWN: its own-scope list still resolves
            // rows, so the 0-by-email below is the missing email search.
            const panelOwnerHeaders = buildMockActorHeaders({
                actorId: accommodation.ownerId,
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.CONVERSATION_VIEW_OWN
                ]
            });
            const emailRes = await app.request(
                `${ADMIN_URL}?search=${encodeURIComponent('juana-inbox-se')}`,
                { headers: panelOwnerHeaders }
            );
            expect(emailRes.status).toBe(200);
            const emailBody = (await emailRes.json()) as { data: { items: unknown[] } };
            expect(emailBody.data.items).toHaveLength(0);

            const fullEmailRes = await app.request(
                `${ADMIN_URL}?search=${encodeURIComponent(registeredEmail)}`,
                { headers: panelOwnerHeaders }
            );
            expect(fullEmailRes.status).toBe(200);
            const fullEmailBody = (await fullEmailRes.json()) as { data: { items: unknown[] } };
            expect(fullEmailBody.data.items).toHaveLength(0);

            const nameRes = await app.request(`${ADMIN_URL}?search=Pedro`, {
                headers: panelOwnerHeaders
            });
            expect(nameRes.status).toBe(200);
            const nameBody = (await nameRes.json()) as { data: { items: unknown[] } };
            expect(nameBody.data.items).toHaveLength(1);
        });
    });
});
