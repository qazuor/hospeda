/**
 * HOS-4145: who loaded a photo, who reviewed it and why it was rejected are internal.
 * Real rows of the three photo tables carry the review columns and the real public
 * routes are read: the photo is served, its review data never is.
 */
import { randomUUID } from 'node:crypto';
import { accommodationMedia, eq, experienceMedia, getDb, venueMedia } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

const CASES = [
    {
        name: 'accommodation',
        path: 'accommodations',
        table: accommodationMedia,
        listingColumn: accommodationMedia.accommodationId,
        create: createListing
    },
    {
        name: 'venue',
        path: 'venues',
        table: venueMedia,
        listingColumn: venueMedia.venueId,
        create: (args: Parameters<typeof createListing>[0]) =>
            createVerticalListing({ ...args, vertical: VerticalEnum.VENUE })
    },
    {
        name: 'experience',
        path: 'experiences',
        table: experienceMedia,
        listingColumn: experienceMedia.experienceId,
        create: (args: Parameters<typeof createListing>[0]) =>
            createVerticalListing({ ...args, vertical: VerticalEnum.EXPERIENCE })
    }
] as const;

describe.each(CASES)('$name public responses carry no photo review data', (fixture) => {
    let listingId: string;
    let uploaderId: string;
    let reviewerId: string;
    const reason = `internal-${randomUUID()}`;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        uploaderId = (await createOwner()).id;
        reviewerId = (await createOwner()).id;
        listingId = await fixture.create({
            ownerId: (await createOwner()).id,
            destinationId: await createVerticalDestination(),
            status: PublicationStatusEnum.PUBLISHED
        });
        // `matrix.jpg` is the approved cover every complete fixture listing is born with.
        await getDb()
            .update(fixture.table)
            .set({
                uploadedById: uploaderId,
                reviewedById: reviewerId,
                reviewedAt: new Date('2026-12-20T10:00:00.000Z'),
                rejectionReason: reason
            })
            .where(eq(fixture.listingColumn, listingId));
    });
    afterAll(async () => testDb.teardown());

    it.each([
        ['detail', () => `/api/v1/public/${fixture.path}/${listingId}`],
        ['list', () => `/api/v1/public/${fixture.path}`]
    ])('%s', async (_name, url) => {
        const res = await app.request(url(), { headers: { 'user-agent': 'vitest' } });
        const body = await res.text();

        expect(res.status).toBe(200);
        expect(body).toContain('matrix.jpg');
        for (const secret of [
            uploaderId,
            reviewerId,
            reason,
            'uploadedById',
            'reviewedById',
            'reviewedAt',
            'rejectionReason'
        ]) {
            expect(body).not.toContain(secret);
        }
    });
});
