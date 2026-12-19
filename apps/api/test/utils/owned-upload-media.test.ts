/**
 * Unit tests for `resolveOwnedUploadMedia` (HOS-2597).
 *
 * The helper is the owner-media guard: only an image OUR upload endpoint
 * produced (own cloud name, `image` resource type, public id inside the
 * entity's own Cloudinary folder) is accepted; the caller's `moderationState`
 * is always stripped and `publicId` is filled from the URL. Every other shape
 * — external URLs, another cloud name, another entity's folder, host spoofing,
 * `http:`, traversal tricks, videos, a contradicting `publicId` — is rejected
 * with a `ServiceError` of code `VALIDATION_ERROR` (maps to HTTP 400).
 *
 * The `env` module is mocked so the cloud-name cases are deterministic; the
 * folder layout comes from `buildEntityFolder` reading `NODE_ENV=test`
 * (`resolveEnvironment()`), so the own-upload fixture URLs are built with the
 * same layout the upload endpoint produces.
 *
 * @module test/utils/owned-upload-media
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEnv } = vi.hoisted(() => ({
    mockEnv: { HOSPEDA_CLOUDINARY_CLOUD_NAME: 'hospeda' as string | undefined }
}));

vi.mock('../../src/utils/env.js', () => ({
    env: mockEnv
}));

import { ModerationStatusEnum } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { resolveOwnedUploadMedia } from '../../src/utils/media/owned-upload-media';

const ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000001';
const VENUE_ID = '00000000-0000-4000-8000-000000000002';
const OTHER_ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000003';

/** Own-folder URL the upload endpoint produces for the accommodation fixture. */
const OWN_URL = `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123.jpg`;
/** The public id `extractPublicId` returns for {@link OWN_URL}. */
const OWN_PUBLIC_ID = `hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123`;

const captureError = (run: () => unknown): ServiceError => {
    try {
        run();
    } catch (error) {
        if (error instanceof ServiceError) return error;
        throw error;
    }
    throw new Error('expected resolveOwnedUploadMedia to throw');
};

beforeEach(() => {
    mockEnv.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

describe('resolveOwnedUploadMedia (HOS-2597)', () => {
    describe('accepts an own-upload URL', () => {
        it('accepts a plain own-upload URL and fills publicId from it', () => {
            const result = resolveOwnedUploadMedia({
                entityType: 'accommodation',
                entityId: ACCOMMODATION_ID,
                media: { url: OWN_URL, caption: 'Pileta' }
            });

            expect(result.publicId).toBe(OWN_PUBLIC_ID);
            expect(result).not.toHaveProperty('moderationState');
            expect(result.caption).toBe('Pileta');
        });

        it('accepts an own-upload URL carrying transform and version segments', () => {
            const url = `https://res.cloudinary.com/hospeda/image/upload/w_400,h_300,c_fill/v1712345678/hospeda/test/venues/${VENUE_ID}/featured/xyz789.jpg`;
            const result = resolveOwnedUploadMedia({
                entityType: 'venue',
                entityId: VENUE_ID,
                media: { url }
            });

            expect(result.publicId).toBe(`hospeda/test/venues/${VENUE_ID}/featured/xyz789`);
        });

        it('keeps a caller publicId that matches the URL', () => {
            const result = resolveOwnedUploadMedia({
                entityType: 'accommodation',
                entityId: ACCOMMODATION_ID,
                media: { url: OWN_URL, publicId: OWN_PUBLIC_ID }
            });

            expect(result.publicId).toBe(OWN_PUBLIC_ID);
        });

        it('strips an explicit moderationState instead of passing it through', () => {
            const result = resolveOwnedUploadMedia({
                entityType: 'accommodation',
                entityId: ACCOMMODATION_ID,
                media: { url: OWN_URL, moderationState: ModerationStatusEnum.APPROVED }
            });

            expect(result).not.toHaveProperty('moderationState');
        });
    });

    describe('rejects every URL that is not one of our own uploads', () => {
        it.each([
            [
                'external URL',
                'https://images.unsplash.com/photo-abc',
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'another cloud name',
                `https://res.cloudinary.com/othercloud/image/upload/v1/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'another entity of the same vertical',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/${OTHER_ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'another vertical folder',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/venues/${VENUE_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'host spoofing',
                'https://evil.res.cloudinary.com.attacker.com/image/upload/v1/hospeda/test/accommodations/x/gallery/abc.jpg',
                ACCOMMODATION_ID,
                'accommodation'
            ],
            ['http scheme', OWN_URL.replace('https:', 'http:'), ACCOMMODATION_ID, 'accommodation'],
            [
                'traversal segments',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/../accommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'encoded traversal',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/%2e%2e/prod/accommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'encoded separator to escape the folder',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/venues%2f${VENUE_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'encoded backslash',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test%5caccommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'video resource type',
                `https://res.cloudinary.com/hospeda/video/upload/v1/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc.mp4`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            [
                'non-upload delivery type',
                `https://res.cloudinary.com/hospeda/image/fetch/v1/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`,
                ACCOMMODATION_ID,
                'accommodation'
            ],
            ['unparseable URL', 'not a url', ACCOMMODATION_ID, 'accommodation'],
            [
                'venue folder mislabeled as experience',
                `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/venues/${VENUE_ID}/gallery/abc.jpg`,
                VENUE_ID,
                'experience'
            ]
        ] as const)('rejects %s', (_label, url, entityId, entityType) => {
            const error = captureError(() =>
                resolveOwnedUploadMedia({
                    entityType,
                    entityId,
                    media: { url }
                })
            );

            expect(error.code).toBe('VALIDATION_ERROR');
            expect(error.message).not.toContain(url);
        });

        it('fails closed when the cloud name env var is unset', () => {
            mockEnv.HOSPEDA_CLOUDINARY_CLOUD_NAME = undefined;

            const error = captureError(() =>
                resolveOwnedUploadMedia({
                    entityType: 'accommodation',
                    entityId: ACCOMMODATION_ID,
                    media: { url: OWN_URL }
                })
            );

            expect(error.code).toBe('VALIDATION_ERROR');
            expect(error instanceof ServiceError).toBe(true);
        });
    });

    describe('publicId cross-check', () => {
        it('rejects a body publicId that contradicts the URL', () => {
            const error = captureError(() =>
                resolveOwnedUploadMedia({
                    entityType: 'accommodation',
                    entityId: ACCOMMODATION_ID,
                    media: { url: OWN_URL, publicId: 'hospeda/prod/accommodations/x/featured' }
                })
            );

            expect(error.code).toBe('VALIDATION_ERROR');
        });

        it('accepts a matching publicId and still strips the caller state', () => {
            const result = resolveOwnedUploadMedia({
                entityType: 'accommodation',
                entityId: ACCOMMODATION_ID,
                media: {
                    url: OWN_URL,
                    publicId: OWN_PUBLIC_ID,
                    moderationState: ModerationStatusEnum.REJECTED
                }
            });

            expect(result.publicId).toBe(OWN_PUBLIC_ID);
            expect(result).not.toHaveProperty('moderationState');
        });
    });
});
