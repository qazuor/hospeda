/**
 * HOS-354 §6.8: the preview link over the real HTTP stack and real rows, for the
 * three verticals (AC-35 to AC-41, API side).
 */
import { createHash } from 'node:crypto';
import {
    accommodations,
    and,
    eq,
    experiences,
    getDb,
    listingPreviewLinks,
    planCatalogModel,
    trials,
    venues
} from '@repo/db';
import { LISTING_PREVIEW_TTL_DAYS, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import {
    issueListingPreviewLink,
    readListingPreview
} from '../../../src/services/listing-preview/listing-preview.service';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createTrial,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog
} from '../listing-publication/publication-routes.helpers';

const app = initApp();
const VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;
type Vertical = (typeof VERTICALS)[number];

const RESOURCE = {
    [VerticalEnum.ACCOMMODATION]: 'accommodations',
    [VerticalEnum.VENUE]: 'venues',
    [VerticalEnum.EXPERIENCE]: 'experiences'
} as const;
const TABLE = {
    [VerticalEnum.ACCOMMODATION]: accommodations,
    [VerticalEnum.VENUE]: venues,
    [VerticalEnum.EXPERIENCE]: experiences
} as const;
const JSON_HEADERS = { 'content-type': 'application/json', 'user-agent': 'vitest' };
const DAY = 86_400_000;

async function createDraft(vertical: Vertical) {
    const owner = await createOwner();
    const base = {
        ownerId: owner.id,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT
    };
    const listingId =
        vertical === VerticalEnum.ACCOMMODATION
            ? await createListing(base)
            : await createVerticalListing({ ...base, vertical });
    return { ownerId: owner.id, listingId };
}

const linkRequest = (args: {
    readonly vertical: Vertical;
    readonly listingId: string;
    readonly method: 'GET' | 'POST' | 'DELETE';
    readonly actorId?: string;
}) =>
    app.request(`/api/v1/protected/${RESOURCE[args.vertical]}/${args.listingId}/preview-link`, {
        method: args.method,
        headers: args.actorId ? actorHeaders({ id: args.actorId }) : JSON_HEADERS
    });

const view = (token: string) =>
    app.request('/api/v1/public/listing-preview/view', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ token })
    });

async function issue(vertical: Vertical, listing: { ownerId: string; listingId: string }) {
    const response = await linkRequest({
        vertical,
        listingId: listing.listingId,
        method: 'POST',
        actorId: listing.ownerId
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    return (await response.json()).data as { token: string; slug: string; expiresAt: string };
}

async function setListing(
    vertical: Vertical,
    listingId: string,
    values: {
        publicationStatus?: PublicationStatusEnum;
        deletedAt?: Date;
        summary?: string;
        description?: string;
    }
) {
    const table = TABLE[vertical];
    await getDb().update(table).set(values).where(eq(table.id, listingId));
}

/**
 * Floors the trial where the first publish would: on the top-ranked sellable version.
 * `createTrial` skips versions without entitlements, which other suites sharing this
 * database leave at the top, and then the two reads would compare different plans.
 */
async function floorTrialOnTopSellableVersion(args: { userId: string; vertical: Vertical }) {
    const versions = await planCatalogModel.findSellableCurrentVersions({
        vertical: args.vertical
    });
    const top = [...versions].sort((a, b) => b.rank - a.rank)[0];
    if (!top) throw new Error('No sellable version');
    await getDb()
        .update(trials)
        .set({ floorEntitlementsVersionId: top.id })
        .where(and(eq(trials.userId, args.userId), eq(trials.vertical, args.vertical)));
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    await testDb.clean();
    validateApiEnv();
});
afterAll(async () => {
    await getDb().delete(listingPreviewLinks);
    await testDb.clean();
    await testDb.teardown();
});

describe.each(VERTICALS)('listing preview link: %s', (vertical) => {
    beforeEach(async () => ensurePublicationCatalog(vertical));

    it('shows a draft to anyone with the link, and the public page stays closed', async () => {
        const listing = await createDraft(vertical);
        const { token, slug } = await issue(vertical, listing);

        const response = await view(token);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(body.data).toMatchObject({ status: 'preview', vertical, slug });
        expect(body.data.listing).toMatchObject({ id: listing.listingId, name: 'Matrix listing' });
        const publicRead = await app.request(`/api/v1/public/${RESOURCE[vertical]}/slug/${slug}`, {
            headers: JSON_HEADERS
        });
        expect(publicRead.status).toBe(404);
    });

    it('returns exactly what the listing will expose once published', async () => {
        const listing = await createDraft(vertical);
        const { token } = await issue(vertical, listing);
        const preview = (await (await view(token)).json()).data.listing;

        // The first publish starts the trial, so the public page is read with it running.
        await createTrial({ userId: listing.ownerId, vertical, status: 'TRIAL_ACTIVE' });
        await floorTrialOnTopSellableVersion({ userId: listing.ownerId, vertical });
        await setListing(vertical, listing.listingId, {
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        const response = await app.request(
            `/api/v1/public/${RESOURCE[vertical]}/slug/${preview.slug}`,
            { headers: JSON_HEADERS }
        );
        const published = (await response.json()).data;

        const publicKeys = new Set(Object.keys(published));
        expect(publicKeys.size).toBeGreaterThan(5);
        expect(new Set(Object.keys(preview))).toEqual(publicKeys);
    });

    it('stores only the digest and keeps one row: a new link voids the old', async () => {
        const listing = await createDraft(vertical);
        const first = await issue(vertical, listing);
        const second = await issue(vertical, listing);

        expect((await view(first.token)).status).toBe(404);
        expect((await view(second.token)).status).toBe(200);
        const rows = await getDb()
            .select()
            .from(listingPreviewLinks)
            .where(eq(listingPreviewLinks.entityId, listing.listingId));
        expect(rows).toHaveLength(1);
        expect(rows[0]?.tokenDigest).toBe(createHash('sha256').update(second.token).digest('hex'));
        expect(JSON.stringify(rows)).not.toContain(second.token);
    });

    it('revokes the link, idempotently, and reports the status without the token', async () => {
        const listing = await createDraft(vertical);
        const { token } = await issue(vertical, listing);
        const request = { vertical, listingId: listing.listingId, actorId: listing.ownerId };

        const before = await (await linkRequest({ ...request, method: 'GET' })).text();
        const revoked = await (await linkRequest({ ...request, method: 'DELETE' })).json();
        const again = await (await linkRequest({ ...request, method: 'DELETE' })).json();
        const after = await (await linkRequest({ ...request, method: 'GET' })).json();

        expect(JSON.parse(before).data.active).toBe(true);
        expect(before).not.toContain(token);
        expect(revoked.data).toEqual({ revoked: true });
        expect(again.data).toEqual({ revoked: false });
        expect(after.data.active).toBe(false);
        expect((await view(token)).status).toBe(404);
    });

    it('expires after 14 days', async () => {
        const listing = await createDraft(vertical);
        const now = new Date();
        const { token } = await issueListingPreviewLink({
            vertical,
            listingId: listing.listingId,
            actorId: listing.ownerId,
            now
        });
        const at = (offset: number) => new Date(now.getTime() + 14 * DAY + offset);

        expect(LISTING_PREVIEW_TTL_DAYS).toBe(14);
        expect((await readListingPreview({ token, now: at(-1000) }))?.status).toBe('preview');
        expect(await readListingPreview({ token, now: at(0) })).toBeNull();
    });

    it('answers only the address once the listing is published', async () => {
        const listing = await createDraft(vertical);
        const { token, slug } = await issue(vertical, listing);
        await setListing(vertical, listing.listingId, {
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });

        const body = await (await view(token)).json();

        expect(body.data).toEqual({ status: 'published', vertical, slug });
    });

    it.each([
        ['moderated', { publicationStatus: PublicationStatusEnum.MODERATED }],
        ['purged', { publicationStatus: PublicationStatusEnum.PURGED }],
        ['deleted', { deletedAt: new Date() }]
    ])('answers the same 404 as an unknown token when the listing is %s', async (_name, change) => {
        const listing = await createDraft(vertical);
        const { token } = await issue(vertical, listing);
        await setListing(vertical, listing.listingId, change);

        const dead = await view(token);
        const unknown = await view('A'.repeat(43));

        expect(dead.status).toBe(404);
        expect(unknown.status).toBe(404);
        expect((await dead.json()).error).toEqual((await unknown.json()).error);
    });

    it('lets only who may edit the listing manage its link', async () => {
        const listing = await createDraft(vertical);
        const stranger = await createOwner();
        const { token } = await issue(vertical, listing);

        for (const method of ['GET', 'POST', 'DELETE'] as const) {
            const request = { vertical, listingId: listing.listingId, method };
            expect((await linkRequest(request)).status).toBe(401);
            expect((await linkRequest({ ...request, actorId: stranger.id })).status).toBe(404);
        }
        // None of the refused calls replaced or revoked the link.
        expect((await view(token)).status).toBe(200);
    });

    it('shows a draft whose texts are still unfinished', async () => {
        const listing = await createDraft(vertical);
        await setListing(vertical, listing.listingId, { summary: '', description: '' });
        const { token } = await issue(vertical, listing);

        const response = await view(token);

        expect(response.status).toBe(200);
        expect((await response.json()).data.listing).toMatchObject({
            summary: '',
            description: ''
        });
    });

    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.UNPUBLISHED_BY_BILLING
    ])('issues, shows and revokes the link of a listing in %s', async (publicationStatus) => {
        const listing = await createDraft(vertical);
        await setListing(vertical, listing.listingId, { publicationStatus });
        const { token } = await issue(vertical, listing);

        expect((await view(token)).status).toBe(200);
        const revoked = await linkRequest({
            vertical,
            listingId: listing.listingId,
            method: 'DELETE',
            actorId: listing.ownerId
        });
        expect(revoked.status).toBe(200);
        expect((await view(token)).status).toBe(404);
    });

    it('issues no link for a published listing', async () => {
        const listing = await createDraft(vertical);
        await createTrial({ userId: listing.ownerId, vertical, status: 'TRIAL_ACTIVE' });
        await setListing(vertical, listing.listingId, {
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });

        const response = await linkRequest({
            vertical,
            listingId: listing.listingId,
            method: 'POST',
            actorId: listing.ownerId
        });

        expect(response.status).toBe(404);
    });
});

it('refuses a malformed token without saying why', async () => {
    expect((await view('x')).status).toBe(404);
});
