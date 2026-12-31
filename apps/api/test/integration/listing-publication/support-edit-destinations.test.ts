/**
 * HOS-3902 (F1.28, HOS-3244): support may move a listing it does not own to
 * another destination, and set an experience's additional ones. Everything that
 * is not content (`slug`) stays refused, alone or next to a destination.
 *
 * Lives apart from `support-edit-route.test.ts` to keep both under 500 lines.
 */
import { randomUUID } from 'node:crypto';
import { getDb, sql } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog,
    readResponse
} from './publication-routes.helpers';

const app = initApp();

const verticals = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;
type Vertical = (typeof verticals)[number];

/** Table (and admin route segment) plus the staff gates of each vertical. */
const config: Readonly<
    Record<Vertical, { table: string; viewAll: PermissionEnum; editAny: PermissionEnum }>
> = {
    [VerticalEnum.ACCOMMODATION]: {
        table: 'accommodations',
        viewAll: PermissionEnum.ACCOMMODATION_VIEW_ALL,
        editAny: PermissionEnum.ACCOMMODATION_UPDATE_ANY
    },
    [VerticalEnum.VENUE]: {
        table: 'venues',
        viewAll: PermissionEnum.VENUE_VIEW_ALL,
        editAny: PermissionEnum.VENUE_EDIT_ALL
    },
    [VerticalEnum.EXPERIENCE]: {
        table: 'experiences',
        viewAll: PermissionEnum.EXPERIENCE_VIEW_ALL,
        editAny: PermissionEnum.EXPERIENCE_EDIT_ALL
    }
};

/** Rows this file inserted: the integration database is shared. */
const userIds: string[] = [];
const destinationIds: string[] = [];

async function seedUser(): Promise<string> {
    const { id } = await createOwner();
    userIds.push(id);
    return id;
}

async function seedDestination(): Promise<string> {
    const id = await createVerticalDestination();
    destinationIds.push(id);
    return id;
}

/** A draft listing owned by one user, plus the support operator who edits it. */
async function seedForeignListing(vertical: Vertical) {
    await ensurePublicationCatalog(vertical);
    const ownerId = await seedUser();
    const supportId = await seedUser();
    const destinationId = await seedDestination();
    const status = PublicationStatusEnum.DRAFT;
    const id =
        vertical === VerticalEnum.ACCOMMODATION
            ? await createListing({ ownerId, destinationId, status, complete: false })
            : await createVerticalListing({ vertical, ownerId, destinationId, status });
    return { id, ownerId, supportId, destinationId };
}

const headersFor = (vertical: Vertical, supportId: string, withAction15 = true) => ({
    ...actorHeaders({
        id: supportId,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            config[vertical].viewAll,
            config[vertical].editAny,
            ...(withAction15 ? [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT] : [])
        ]
    }),
    'x-action-reason': encodeURIComponent('La dueña pidió cambiar el destino')
});

async function save(args: {
    readonly vertical: Vertical;
    readonly id: string;
    readonly supportId: string;
    readonly body: unknown;
    readonly withAction15?: boolean;
    /** The panel's form saves with PUT. */
    readonly method?: 'PATCH' | 'PUT';
}) {
    return readResponse(
        await app.request(`/api/v1/admin/${config[args.vertical].table}/${args.id}`, {
            method: args.method ?? 'PATCH',
            headers: headersFor(args.vertical, args.supportId, args.withAction15),
            body: JSON.stringify(args.body)
        })
    );
}

/** The two columns these cases must see changed, or untouched. */
async function readRow(vertical: Vertical, id: string) {
    const rows = await getDb().execute(
        sql`SELECT destination_id AS "destinationId", slug FROM ${sql.identifier(config[vertical].table)} WHERE id = ${id}::uuid`
    );
    return rows.rows[0] as { destinationId: string; slug: string };
}

async function readEditedFields(id: string): Promise<string[][]> {
    const rows = await getDb().execute(
        sql`SELECT changes FROM domain_event WHERE entity_id = ${id} AND actor_type = 'admin' AND event_type = 'listing.edited'`
    );
    return (rows.rows as { changes: { field: string }[] }[]).map(({ changes }) =>
        changes.map(({ field }) => field)
    );
}

/** Additional destinations as the edit form reads them back on reload. */
async function readAdditional(id: string, supportId: string): Promise<string[]> {
    const response = await readResponse(
        await app.request(`/api/v1/admin/experiences/${id}`, {
            headers: headersFor(VerticalEnum.EXPERIENCE, supportId)
        })
    );
    expect(response.status).toBe(200);
    const data = response.body.data as { additionalDestinations?: { id: string }[] };
    return (data.additionalDestinations ?? []).map((destination) => destination.id).sort();
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});

afterEach(async () => {
    for (const userId of userIds.splice(0)) {
        await getDb().execute(
            sql`DELETE FROM email_outbox WHERE recipient_user_id = ${userId}::uuid`
        );
        for (const { table } of Object.values(config)) {
            await getDb().execute(
                sql`DELETE FROM ${sql.identifier(table)} WHERE owner_id = ${userId}::uuid`
            );
        }
    }
    for (const id of destinationIds.splice(0)) {
        await getDb().execute(sql`DELETE FROM destinations WHERE id = ${id}::uuid`);
    }
});

afterAll(async () => testDb.teardown());

describe.each(
    verticals
)('support moves a foreign listing to another destination — %s', (vertical) => {
    it('saves the primary destination, records the edit and tells the owner (AC-F1-4.4)', async () => {
        // Arrange
        const { id, ownerId, supportId } = await seedForeignListing(vertical);
        const target = await seedDestination();

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: { destinationId: target }
        });

        // Assert
        expect(response.status).toBe(200);
        expect((await readRow(vertical, id)).destinationId).toBe(target);
        expect(await readEditedFields(id)).toEqual([['destinationId']]);
        const emails = await getDb().execute(
            sql`SELECT payload FROM email_outbox WHERE recipient_user_id = ${ownerId}::uuid AND template = 'verticals.listing-content-edited-by-support'`
        );
        expect(emails.rows).toHaveLength(1);
        expect(emails.rows[0]).toMatchObject({ payload: { parts: ['other'] } });
    });

    it('still refuses a destination that does not exist (400) and saves nothing', async () => {
        // Arrange
        const { id, supportId } = await seedForeignListing(vertical);
        const before = await readRow(vertical, id);

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: { destinationId: randomUUID() }
        });

        // Assert
        expect(response.status).toBe(400);
        expect(response.body.error?.code).toBe('VALIDATION_ERROR');
        expect(await readRow(vertical, id)).toEqual(before);
    });

    it.each([
        ['slug alone', false],
        ['slug next to a valid destination', true]
    ])('refuses %s with 403 and saves nothing (AC-F1-4.5)', async (_label, withDestination) => {
        // Arrange
        const { id, supportId } = await seedForeignListing(vertical);
        const target = await seedDestination();
        const before = await readRow(vertical, id);

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: {
                slug: `otro-${randomUUID().slice(0, 8)}`,
                ...(withDestination ? { destinationId: target } : {})
            }
        });

        // Assert
        expect(response.status).toBe(403);
        expect(response.body.error?.code).toBe('FORBIDDEN');
        expect(await readRow(vertical, id)).toEqual(before);
        expect(await readEditedFields(id)).toEqual([]);
    });

    it('refuses an actor without the foreign-edit permission (403)', async () => {
        // Arrange
        const { id, supportId, destinationId } = await seedForeignListing(vertical);
        const target = await seedDestination();

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: { destinationId: target },
            withAction15: false
        });

        // Assert
        expect(response.status).toBe(403);
        expect((await readRow(vertical, id)).destinationId).toBe(destinationId);
    });
});

describe('support edits the additional destinations of a foreign experience', () => {
    const vertical = VerticalEnum.EXPERIENCE;

    it.each([
        'PATCH',
        'PUT'
    ] as const)('%s saves them, and they come back on reload next to a new primary (AC-F1-4.4)', async (method) => {
        // Arrange
        const { id, supportId } = await seedForeignListing(vertical);
        const primary = await seedDestination();
        const additional = [await seedDestination(), await seedDestination()].sort();

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: { destinationId: primary, additionalDestinationIds: additional },
            method
        });

        // Assert
        expect(response.status).toBe(200);
        expect((await readRow(vertical, id)).destinationId).toBe(primary);
        expect(await readAdditional(id, supportId)).toEqual(additional);
        expect(await readEditedFields(id)).toEqual([['additionalDestinationIds', 'destinationId']]);
    });

    it('refuses the primary repeated as an additional one (400) and saves nothing', async () => {
        // Arrange
        const { id, supportId } = await seedForeignListing(vertical);
        const target = await seedDestination();
        const before = await readRow(vertical, id);

        // Act
        const response = await save({
            vertical,
            id,
            supportId,
            body: { destinationId: target, additionalDestinationIds: [target] }
        });

        // Assert
        expect(response.status).toBe(400);
        expect(await readRow(vertical, id)).toEqual(before);
        expect(await readAdditional(id, supportId)).toEqual([]);
    });
});
