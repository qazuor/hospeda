import { auditLogEntries, experiences, getDb, venues } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import { seedPublicAccommodation } from '../helpers/seed-public-accommodation';

describe('user related lists', () => {
    let app: ReturnType<typeof initApp>;
    let headers: Record<string, string>;
    let firstOwner: string;
    let secondOwner: string;

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        validateApiEnv();
        app = initApp();
        const admin = await createMockActorUser({ label: 'related-lists-admin' });
        headers = buildMockActorHeaders({
            actorId: admin.id,
            role: RoleEnum.ADMIN,
            permissions: [
                PermissionEnum.ACCESS_API_ADMIN,
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCOMMODATION_VIEW_ALL,
                PermissionEnum.VENUE_VIEW_ALL,
                PermissionEnum.EXPERIENCE_VIEW_ALL,
                PermissionEnum.AUDIT_LOG_VIEW
            ]
        });
        const first = await seedPublicAccommodation();
        const second = await seedPublicAccommodation();
        firstOwner = first.ownerId;
        secondOwner = second.ownerId;
        const db = getDb();
        for (const { ownerId, destinationId } of [first, second]) {
            const base = {
                ownerId,
                destinationId,
                publicationStatus: 'DRAFT' as const,
                inactiveSince: new Date(),
                deadlinesVersion: 1,
                name: 'Related listing',
                summary: 'Fixture summary',
                description: 'Fixture description'
            };
            await db.insert(venues).values({
                ...base,
                slug: `venue-${ownerId}`,
                type: 'RESTAURANT',
                businessLines: ['food']
            });
            await db
                .insert(experiences)
                .values({ ...base, slug: `experience-${ownerId}`, type: 'KAYAK_RENTAL' });
            await db.insert(auditLogEntries).values({
                logType: 'audit',
                eventType: 'billing.mutation',
                severity: 'info',
                actorId: ownerId,
                message: 'Related audit action',
                loggedAt: new Date()
            });
        }
    });

    afterAll(async () => testDb.teardown());

    it.each([
        ['accommodations', 'ownerId'],
        ['venues', 'ownerId'],
        ['experiences', 'ownerId'],
        ['audit-logs', 'actorId']
    ] as const)('filters %s to the selected account', async (endpoint, key) => {
        for (const id of [firstOwner, secondOwner]) {
            const res = await app.request(`/api/v1/admin/${endpoint}?${key}=${id}`, { headers });
            expect(res.status, endpoint).toBe(200);
            const body = await res.json();
            expect(body.data.pagination.total).toBe(1);
            expect(body.data.items).toEqual([expect.objectContaining({ [key]: id })]);
        }
    });
});
