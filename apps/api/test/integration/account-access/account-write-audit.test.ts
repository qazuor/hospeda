/**
 * HOS-354 §6.5 over the real HTTP stack and real rows: an owner edit reaches the
 * register (AC-18, AC-19) and an action-15 edit from the web leaves its event (AC-21).
 */
import { and, auditLogEntries, domainEventModel, eq, getDb } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    createTrial,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog
} from '../listing-publication/publication-routes.helpers';

const app = initApp();
const QUESTION = 'Aceptan mascotas en el patio?';

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    await testDb.clean();
    validateApiEnv();
    await ensurePublicationCatalog(VerticalEnum.VENUE);
});
afterAll(async () => testDb.teardown());

async function addFaq(input: {
    readonly venueId: string;
    readonly headers: Record<string, string>;
}) {
    return app.request(`/api/v1/protected/venues/${input.venueId}/faqs`, {
        method: 'POST',
        headers: {
            ...input.headers,
            'content-type': 'application/json',
            'user-agent': 'vitest'
        },
        body: JSON.stringify({ question: QUESTION, answer: 'Si, con correa y en el patio.' })
    });
}

const createDraftVenue = async () => {
    const owner = await createOwner();
    const venueId = await createVerticalListing({
        ownerId: owner.id,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT,
        vertical: VerticalEnum.VENUE
    });
    return { ownerId: owner.id, venueId };
};

const rowsOf = (subjectId: string, targetId: string) =>
    getDb()
        .select()
        .from(auditLogEntries)
        .where(
            and(eq(auditLogEntries.subjectId, subjectId), eq(auditLogEntries.targetId, targetId))
        );

describe('account write register', () => {
    it('records who edited, in which account, and only the field names', async () => {
        const { ownerId, venueId } = await createDraftVenue();

        await createTrial({
            userId: ownerId,
            vertical: VerticalEnum.VENUE,
            status: 'TRIAL_ACTIVE'
        });

        const response = await addFaq({
            venueId,
            headers: actorHeaders({
                id: ownerId,
                permissions: [PermissionEnum.VENUE_EDIT_OWN]
            })
        });

        expect(response.status).toBeLessThan(300);
        const rows = await vi.waitFor(async () => {
            const found = await rowsOf(ownerId, venueId);
            expect(found).toHaveLength(1);
            return found;
        });
        expect(rows[0]).toMatchObject({
            logType: 'account',
            actorId: ownerId,
            accessSessionId: null,
            method: 'POST',
            statusCode: response.status,
            data: { fields: ['question', 'answer'] }
        });
        expect(JSON.stringify(rows[0])).not.toContain('mascotas');
    });

    it('leaves the admin event when action 15 edits from the web', async () => {
        const { venueId } = await createDraftVenue();
        const staff = await createOwner();

        const response = await addFaq({
            venueId,
            headers: actorHeaders({
                id: staff.id,
                permissions: [
                    PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
                    PermissionEnum.VENUE_EDIT_ALL
                ]
            })
        });

        expect(response.status).toBeLessThan(300);
        const events = await domainEventModel.findByEntity({
            entityType: 'venue',
            entityId: venueId
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            eventType: 'listing.edited',
            actorType: 'admin',
            actorId: staff.id,
            changes: [{ field: 'faqs' }]
        });
    });
});
