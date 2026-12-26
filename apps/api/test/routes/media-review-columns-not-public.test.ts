/**
 * HOS-4145: no public response may carry the review columns of a photo.
 *
 * Every route strips its answer with its `responseSchema`, so a field no public
 * response schema declares cannot leave the API. This walks the published responses of
 * every `/api/v1/public/*` route, and checks that the two composers that build the
 * public gallery drop the columns from the rows they receive. The real HTTP answers
 * over real rows are in
 * `test/integration/listing-photos/media-review-columns-not-public.integration.test.ts`.
 */
import type { AccommodationMedia, BaseListingMedia } from '@repo/schemas';
import { ModerationStatusEnum } from '@repo/schemas';
import { composeAccommodationMedia, composeListingMedia } from '@repo/service-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';

const REVIEW_FIELDS = ['uploadedById', 'reviewedById', 'reviewedAt', 'rejectionReason'] as const;

type Json = Record<string, unknown>;

/** Collects every property name a JSON schema can answer, following `$ref`. */
function collectProperties(input: {
    readonly node: unknown;
    readonly document: Json;
    readonly names: Set<string>;
    readonly seen: Set<unknown>;
}): void {
    const { node, document, names, seen } = input;
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const visit = (next: unknown) => collectProperties({ node: next, document, names, seen });
    if (Array.isArray(node)) {
        node.forEach(visit);
        return;
    }
    const record = node as Json;
    if (typeof record.$ref === 'string') {
        visit(
            record.$ref
                .replace('#/', '')
                .split('/')
                .reduce<unknown>((at, key) => (at as Json | undefined)?.[key], document)
        );
    }
    if (record.properties !== null && typeof record.properties === 'object') {
        for (const name of Object.keys(record.properties)) names.add(name);
    }
    Object.values(record).forEach(visit);
}

describe('photo review columns are not public (HOS-4145)', () => {
    let document: Json;

    beforeAll(async () => {
        validateApiEnv();
        const res = await initApp().request('/docs/openapi.json', {
            headers: { 'user-agent': 'vitest', origin: 'http://localhost:3000' }
        });
        document = (await res.json()) as Json;
    });

    it('no public route declares them in a response', () => {
        const offenders: string[] = [];
        const allNames = new Set<string>();
        for (const [path, item] of Object.entries(document.paths as Json)) {
            if (!path.startsWith('/api/v1/public/')) continue;
            for (const [method, operation] of Object.entries(item as Json)) {
                const names = new Set<string>();
                collectProperties({
                    node: (operation as Json).responses,
                    document,
                    names,
                    seen: new Set()
                });
                for (const name of names) allNames.add(name);
                for (const field of REVIEW_FIELDS) {
                    if (names.has(field)) offenders.push(`${method} ${path}: ${field}`);
                }
            }
        }

        // The walk really reaches the photos of the listing payloads.
        expect(allNames.has('featuredImage')).toBe(true);
        expect(offenders).toEqual([]);
    });

    it('the gallery composers drop them from the rows', () => {
        const row = {
            id: '11111111-1111-4111-8111-111111111111',
            url: 'https://example.test/photo.jpg',
            moderationState: ModerationStatusEnum.APPROVED,
            state: 'visible',
            isFeatured: false,
            sortOrder: 0,
            uploadedById: '22222222-2222-4222-8222-222222222222',
            reviewedById: '33333333-3333-4333-8333-333333333333',
            reviewedAt: new Date('2026-12-20T10:00:00.000Z'),
            rejectionReason: 'Blurry'
        };

        const accommodation = composeAccommodationMedia({
            rows: [row as unknown as AccommodationMedia],
            videos: undefined
        });
        const listing = composeListingMedia({
            rows: [row as unknown as BaseListingMedia],
            videos: undefined
        });

        for (const media of [accommodation, listing]) {
            expect(media.gallery).toHaveLength(1);
            for (const field of REVIEW_FIELDS) {
                expect(media.gallery?.[0]).not.toHaveProperty(field);
            }
        }
    });
});
