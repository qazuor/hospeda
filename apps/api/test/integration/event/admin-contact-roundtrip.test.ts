/**
 * HOS-3880 (F1.7, AC-F1-2.3): the contact an admin edits on an event is saved
 * and comes back on the next read. The payload uses the ids of the panel's
 * contact section (`contactInfo.*`), driven end to end against the real app.
 */
import { randomUUID } from 'node:crypto';
import { eq, events, getDb, users } from '@repo/db';
import { EventCategoryEnum, EventDatePrecisionEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { createTestUser } from '../../e2e/setup/seed-helpers';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, readResponse } from '../listing-publication/publication-routes.helpers';

const app = initApp();

const EMAIL = 'contacto@evento.com';
const PHONE = '+54 9 3442 123456';

let eventId: string;
let adminId: string;

const headers = () =>
    actorHeaders({
        id: adminId,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.EVENT_UPDATE,
            PermissionEnum.EVENT_VIEW_ALL
        ]
    });

/** The panel's form saves with PUT; PATCH shares its schema and its merge. */
const METHODS = ['PATCH', 'PUT'] as const;

const saveEvent = async (method: (typeof METHODS)[number], body: unknown) =>
    readResponse(
        await app.request(`/api/v1/admin/events/${eventId}`, {
            method,
            headers: headers(),
            body: JSON.stringify(body)
        })
    );

/** Re-reads the event through the admin detail route, as a page reload does. */
const readContact = async () => {
    const response = await readResponse(
        await app.request(`/api/v1/admin/events/${eventId}`, { headers: headers() })
    );
    expect(response.status).toBe(200);
    return (response.body.data as { contactInfo?: unknown } | undefined)?.contactInfo;
};

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});

beforeEach(async () => {
    const suffix = randomUUID().slice(0, 8);
    const admin = await createTestUser({
        email: `event-contact-${suffix}@example.test`,
        slug: `event-contact-${suffix}`
    });
    adminId = admin.id;
    const [row] = await getDb()
        .insert(events)
        .values({
            slug: `event-contact-${suffix}`,
            name: `Event contact fixture ${suffix}`,
            summary: 'Event seeded for the admin contact round-trip test.',
            description: 'Event description seeded for the admin contact round-trip test.',
            category: EventCategoryEnum.MUSIC,
            date: {
                start: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                precision: EventDatePrecisionEnum.EXACT
            },
            authorId: admin.id,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED'
        })
        .returning({ id: events.id });
    if (!row) throw new Error('event seed returned no row');
    eventId = row.id;
});

// The integration database is shared: remove only what this file inserted.
afterEach(async () => {
    await getDb().delete(events).where(eq(events.id, eventId));
    await getDb().delete(users).where(eq(users.id, adminId));
});

afterAll(async () => testDb.teardown());

describe.each(METHODS)('%s /api/v1/admin/events/:id — contact (HOS-3880)', (method) => {
    it('saves the email and the phone, and both come back on reload', async () => {
        // Act
        const response = await saveEvent(method, {
            contactInfo: { personalEmail: EMAIL, mobilePhone: PHONE }
        });

        // Assert
        expect(response.status).toBe(200);
        expect(await readContact()).toMatchObject({ personalEmail: EMAIL, mobilePhone: PHONE });
    });

    it('a later edit of the phone alone keeps the email', async () => {
        // Arrange
        await saveEvent(method, { contactInfo: { personalEmail: EMAIL, mobilePhone: PHONE } });

        // Act
        const response = await saveEvent(method, {
            contactInfo: { mobilePhone: '+54 9 3442 654321' }
        });

        // Assert
        expect(response.status).toBe(200);
        expect(await readContact()).toMatchObject({
            personalEmail: EMAIL,
            mobilePhone: '+54 9 3442 654321'
        });
    });

    it('refuses the retired `contact` block with 400 instead of dropping it', async () => {
        expect((await saveEvent(method, { contact: { email: EMAIL } })).status).toBe(400);
    });
});
