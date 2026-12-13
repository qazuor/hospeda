/**
 * Tests for GET /api/v1/protected/venues/:id/whatsapp (HOS-2256, HOS-2709).
 *
 * A guest gets 401 and no number; a malformed id gets 400; the handler answers
 * with whatever the service decided and turns a service error into a thrown
 * `ServiceError`, so the 404 is the shared, enumeration-safe one.
 */
import { describe, expect, it, vi } from 'vitest';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getVenueWhatsappForViewer: read };
});

import { initApp } from '../../../../src/app';
import { handleGetVenueWhatsapp } from '../../../../src/routes/venue/protected/getWhatsapp';
import { validateApiEnv } from '../../../../src/utils/env';

const ID = 'aaaaaaaa-0000-4000-8000-000000002256';
const BASE = `/api/v1/protected/venues/${ID}`;
const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

describe('GET /protected/venues/:id/whatsapp', () => {
    it('answers 401 to a guest and never reaches the service', async () => {
        validateApiEnv();
        const app = await initApp();

        const res = await app.request(`/api/v1/protected/venues/${ID}/whatsapp`, {
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });

        expect(res.status).toBe(401);
        // The early auth error carries the header too, not only the handler's answers.
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(await res.text()).not.toMatch(/\+54|number/);
        expect(read).not.toHaveBeenCalled();
    });

    it.each([
        ['GET', `${BASE}/whatsapp/`],
        ['GET', `/api/v1/%70rotected/venues/${ID.toUpperCase()}/%77hatsapp?view=1`],
        ['HEAD', `${BASE}/whatsapp`]
    ])('keeps the guest response private for %s %s', async (method, path) => {
        const res = await initApp().request(path, { method, headers: HEADERS });

        expect(res.status).toBe(401);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
    });

    it.each([
        ['GET', `${BASE}/WhatsApp`],
        ['GET', `${BASE}/whatsapp//`],
        ['GET', `${BASE}/whatsapp%2F`],
        ['GET', `${BASE}/whatsapp/extra`],
        ['POST', `${BASE}/whatsapp`]
    ])('does not apply the WhatsApp header to %s %s', async (method, path) => {
        const res = await initApp().request(path, { method, headers: HEADERS });

        expect(res.status).not.toBe(200);
        expect(res.headers.get('cache-control')).not.toBe('private, no-store');
    });

    it('marks the early password-change 403 private, no-store', async () => {
        const res = await initApp().request(`${BASE}/whatsapp`, {
            headers: {
                ...HEADERS,
                'x-mock-actor-id': ID,
                'x-mock-actor-role': 'USER',
                'x-mock-must-change-password': 'true'
            }
        });

        expect(res.status).toBe(403);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(await res.json()).toMatchObject({ error: { code: 'PASSWORD_CHANGE_REQUIRED' } });
    });

    it('returns the number the service resolved', async () => {
        read.mockResolvedValueOnce({ data: { number: '+54 9 343 7654321' } });

        const result = await handleGetVenueWhatsapp({} as never, { id: ID });

        expect(result).toEqual({ number: '+54 9 343 7654321' });
        expect(read).toHaveBeenCalledWith(expect.anything(), { venueId: ID });
    });

    it('throws the service error (shared 404) instead of answering a number', async () => {
        read.mockResolvedValueOnce({ error: { code: 'NOT_FOUND', message: 'venue not found' } });

        await expect(handleGetVenueWhatsapp({} as never, { id: ID })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
    });
});
