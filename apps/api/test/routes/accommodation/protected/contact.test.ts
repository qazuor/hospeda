/**
 * Integration tests for GET /api/v1/protected/accommodations/:id/contact
 *
 * Tests route registration, authentication, and basic behavior.
 * The contact endpoint resolves preferred email/phone from accommodation's
 * contactInfo JSONB field.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetById } = vi.hoisted(() => ({ mockGetById: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    AccommodationService: vi.fn().mockImplementation(function () {
        return { getById: mockGetById };
    })
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/protected/accommodations';
const VALID_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GUEST_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };
const USER_HEADERS = {
    ...GUEST_HEADERS,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'x-mock-actor-permissions': JSON.stringify([])
};

const PUBLISHED = (contactInfo: Record<string, unknown> | null) => ({
    data: { id: VALID_UUID, publicationStatus: 'PUBLISHED', contactInfo },
    error: undefined
});

describe('GET /api/v1/protected/accommodations/:id/contact', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetById.mockResolvedValue(
            PUBLISHED({
                preferredEmail: 'work',
                personalEmail: 'personal@example.com',
                workEmail: 'work@example.com',
                preferredPhone: 'mobile',
                mobilePhone: '+5493442123456',
                website: 'https://example.com'
            })
        );
    });

    describe('Authentication', () => {
        it('should return 401 for a guest actor', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: { ...GUEST_HEADERS, 'x-mock-actor-role': 'GUEST' }
            });

            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('UNAUTHORIZED');
            expect(mockGetById).not.toHaveBeenCalled();
        });

        it('should return 401 when no auth headers are provided', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: GUEST_HEADERS
            });

            expect(res.status).toBe(401);
        });
    });

    describe('Resolved contact', () => {
        it('should answer 200 JSON with the preferred email, phone and website of a signed-in user', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: USER_HEADERS
            });

            expect(res.status).toBe(200);
            expect(res.headers.get('content-type') ?? '').toContain('application/json');
            const body = await res.json();
            expect(body).toEqual({
                success: true,
                data: {
                    email: 'work@example.com',
                    phone: '+5493442123456',
                    website: 'https://example.com'
                }
            });
        });

        it('should answer 200 with an empty object when the accommodation has no contact info', async () => {
            mockGetById.mockResolvedValue(PUBLISHED(null));

            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: USER_HEADERS
            });

            expect(res.status).toBe(200);
            expect(await res.json()).toEqual({ success: true, data: {} });
        });

        it('should answer 404 NOT_FOUND for an unpublished accommodation', async () => {
            mockGetById.mockResolvedValue({
                data: {
                    id: VALID_UUID,
                    publicationStatus: 'DRAFT',
                    contactInfo: { personalEmail: 'x@y.z' }
                },
                error: undefined
            });

            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: USER_HEADERS
            });

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
            expect(JSON.stringify(body)).not.toContain('x@y.z');
        });

        it('should answer 404 when the service reports NOT_FOUND', async () => {
            mockGetById.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
            });

            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'GET',
                headers: USER_HEADERS
            });

            expect(res.status).toBe(404);
        });
    });

    describe('HTTP Method Restrictions', () => {
        it('should reject POST requests', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'POST',
                headers: GUEST_HEADERS
            });

            expect(res.status).toBe(404);
        });

        it('should reject DELETE requests', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/contact`, {
                method: 'DELETE',
                headers: GUEST_HEADERS
            });

            expect(res.status).toBe(404);
        });
    });
});
