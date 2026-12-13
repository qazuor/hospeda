/**
 * Tests for GET /api/v1/protected/accommodations/:id/whatsapp (HOS-2709).
 *
 * Any signed-in account (free or VIP; no plan is consulted) reads the number of a
 * PUBLISHED accommodation; guests get 401; an unpublished or deleted accommodation
 * answers 404 and never a number; every answer is `private, no-store`.
 */

import { AccommodationService } from '@repo/service-core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import { resolveWhatsAppPayload } from '../../../../src/routes/accommodation/protected/getWhatsApp.js';
import type { AppOpenAPI } from '../../../../src/types.js';

describe('resolveWhatsAppPayload (HOS-2709)', () => {
    it('emits the number with the rollout flags derived from the new rule', () => {
        expect(resolveWhatsAppPayload({ number: '+5493442123456' })).toEqual({
            number: '+5493442123456',
            direct: true,
            entitled: true
        });
    });

    it('emits a null number with no direct link when none is configured', () => {
        expect(resolveWhatsAppPayload({ number: null })).toEqual({
            number: null,
            direct: false,
            entitled: true
        });
    });
});

const BASE = '/api/v1/protected/accommodations';
const VALID_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('GET /api/v1/protected/accommodations/:id/whatsapp', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe('Route Registration', () => {
        it('should be registered and reachable (not 404)', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            // 401 is expected without auth — NOT 404
            expect(res.status).not.toBe(404);
        });

        it('should return JSON content-type', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            const ct = res.headers.get('content-type') ?? '';
            expect(ct).toContain('application/json');
        });
    });

    describe('Authentication', () => {
        it('should return 401 for guest actor', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                method: 'GET',
                headers: {
                    'user-agent': 'vitest',
                    accept: 'application/json',
                    'x-mock-actor-role': 'GUEST'
                }
            });
            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
        });

        it('returns an uncached 401 before validating the ID without a session', async () => {
            const res = await app.request(`${BASE}/not-a-uuid/whatsapp`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(401);
            expect(res.headers.get('cache-control')).toBe('private, no-store');
            expect(await res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
        });
    });

    const USER_HEADERS = {
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-role': 'USER',
        'x-mock-actor-id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'x-mock-actor-permissions': JSON.stringify([])
    };

    const stubAccommodation = (data: Record<string, unknown> | null) =>
        vi.spyOn(AccommodationService.prototype, 'getById').mockResolvedValue({
            data,
            error: undefined
        } as unknown as Awaited<ReturnType<AccommodationService['getById']>>);

    it('gives any signed-in account the number of a published accommodation, no-store', async () => {
        const getById = stubAccommodation({
            id: VALID_UUID,
            ownerId: 'owner-other',
            publicationStatus: 'PUBLISHED',
            contactInfo: { whatsapp: '+5493442123456' }
        });
        try {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                headers: USER_HEADERS
            });
            expect(res.status).toBe(200);
            expect(res.headers.get('cache-control')).toBe('private, no-store');
            const body = await res.json();
            expect(body.data.number).toBe('+5493442123456');
        } finally {
            getById.mockRestore();
        }
    });

    it.each([
        ['a draft', { publicationStatus: 'DRAFT' }],
        ['a deleted accommodation', { publicationStatus: 'PUBLISHED', deletedAt: new Date() }]
    ])('answers 404 and never a number for %s', async (_name, extra) => {
        const getById = stubAccommodation({
            id: VALID_UUID,
            contactInfo: { whatsapp: '+5493442123456' },
            ...extra
        });
        try {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                headers: USER_HEADERS
            });
            expect(res.status).toBe(404);
            expect(res.headers.get('cache-control')).toBe('private, no-store');
            expect(await res.text()).not.toContain('3442123456');
        } finally {
            getById.mockRestore();
        }
    });

    it('validates the signed-in request before calling the service', async () => {
        const getById = stubAccommodation(null);
        try {
            const res = await app.request(`${BASE}/not-a-uuid/whatsapp`, { headers: USER_HEADERS });
            expect(res.status).toBe(400);
            expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
            expect(getById).not.toHaveBeenCalled();
        } finally {
            getById.mockRestore();
        }
    });

    it.each(['GONE', 'NOT_FOUND'] as const)('maps service %s to the same 404', async (code) => {
        const getById = vi.spyOn(AccommodationService.prototype, 'getById').mockResolvedValue({
            error: { code, message: 'Internal lookup detail' }
        } as Awaited<ReturnType<AccommodationService['getById']>>);
        try {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                headers: USER_HEADERS
            });
            expect(res.status).toBe(404);
            expect(await res.json()).toEqual({
                success: false,
                error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
            });
        } finally {
            getById.mockRestore();
        }
    });

    describe('HTTP Method Restrictions', () => {
        it('should reject POST requests', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/whatsapp`, {
                method: 'POST',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            // The protected auth gate answers before routing: a guest POST is 401, not 404.
            expect(res.status).toBe(401);
        });
    });
});
