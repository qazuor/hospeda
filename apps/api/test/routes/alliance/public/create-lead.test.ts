/**
 * Tests for POST /api/v1/public/alliance/leads (HOS-277 §6.3)
 *
 * Verifies:
 * 1. Route is registered and reachable
 * 2. Accepts a valid submission without authentication
 * 3. Honeypot field present → silent 200 with empty body (bot reject)
 * 4. Missing required fields → 400 validation error
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateLead } = vi.hoisted(() => ({ mockCreateLead: vi.fn() }));

// The route builds its own `AllianceLeadService`; this stand-in answers `createLead`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AllianceLeadService: class {
        createLead = mockCreateLead;
    }
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/alliance/leads';
const LEAD_ID = '11111111-1111-4111-b111-111111111111';

/**
 * Minimal valid lead payload matching AllianceLeadSubmissionSchema.
 * Uses `sponsor`: since AC:V7:15 (HOS-1489) a Partner applies through PP1
 * and the alliance intake rejects `kind: 'partner'`.
 */
const VALID_LEAD_PAYLOAD = {
    kind: 'sponsor',
    contactName: 'Juan Pérez',
    email: 'juan@example.com',
    message: 'Quiero patrocinar contenido de la plataforma.'
};

describe('POST /api/v1/public/alliance/leads (HOS-277)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockCreateLead.mockReset();
        mockCreateLead.mockResolvedValue({ data: { id: LEAD_ID } });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 400 MISSING_REQUIRED_HEADER without a user-agent', async () => {
            // `user-agent` is a transport header: without it the request stops at 400 before routing.
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(VALID_LEAD_PAYLOAD)
            });
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error?: { code?: string } };
            expect(body.error?.code).toBe('MISSING_REQUIRED_HEADER');
            expect(mockCreateLead).not.toHaveBeenCalled();
        });
    });

    // -------------------------------------------------------------------------
    // Public access (no auth required)
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('does not require authentication', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify(VALID_LEAD_PAYLOAD)
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as { data?: { id?: string } };
            expect(body.data?.id).toBe(LEAD_ID);
            expect(mockCreateLead).toHaveBeenCalledOnce();
        });
    });

    // -------------------------------------------------------------------------
    // Honeypot guard
    // -------------------------------------------------------------------------

    describe('Honeypot spam guard', () => {
        it('returns a success facade with the nil-UUID sentinel id when honeypot field is populated', async () => {
            const botPayload = {
                ...VALID_LEAD_PAYLOAD,
                _hp: 'I am a bot'
            };

            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify(botPayload)
            });

            expect(res.status).toBe(200);
            expect(mockCreateLead).not.toHaveBeenCalled();
            const body = (await res.json()) as {
                success?: boolean;
                data?: Record<string, unknown>;
            };
            expect(body.success).toBe(true);
            expect(body.data).toHaveProperty('id', '00000000-0000-0000-0000-000000000000');
            expect(body.data).not.toHaveProperty('createdAt');
        });

        it('does NOT block when _hp is empty string', async () => {
            const payload = {
                ...VALID_LEAD_PAYLOAD,
                _hp: ''
            };

            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify(payload)
            });

            // Not a honeypot block: the service is reached and its id comes back.
            expect(res.status).toBe(200);
            expect(mockCreateLead).toHaveBeenCalledOnce();
        });
    });

    // -------------------------------------------------------------------------
    // Validation
    // -------------------------------------------------------------------------

    describe('Input Validation', () => {
        it('rejects kind partner with 400 (AC:V7:15: Partner applies through PP1)', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify({
                    ...VALID_LEAD_PAYLOAD,
                    kind: 'partner',
                    partnerType: 'business'
                })
            });

            expect(res.status).toBe(400);
        });

        it('rejects missing required fields with 400', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                // Missing kind, contactName, email, message
                body: JSON.stringify({})
            });
            expect(res.status).toBe(400);
            expect(mockCreateLead).not.toHaveBeenCalled();
        });

        it('rejects invalid email with 400', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify({
                    ...VALID_LEAD_PAYLOAD,
                    email: 'not-an-email'
                })
            });
            expect(res.status).toBe(400);
            expect(mockCreateLead).not.toHaveBeenCalled();
        });

        it('rejects an invalid kind with 400', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest'
                },
                body: JSON.stringify({
                    ...VALID_LEAD_PAYLOAD,
                    kind: 'not-a-kind'
                })
            });
            expect(res.status).toBe(400);
            expect(mockCreateLead).not.toHaveBeenCalled();
        });
    });

    // -------------------------------------------------------------------------
    // HTTP method restriction
    // -------------------------------------------------------------------------

    describe('HTTP Method Restrictions', () => {
        it('rejects GET requests', async () => {
            const res = await app.request(BASE, {
                method: 'GET',
                headers: { 'user-agent': 'vitest' }
            });
            expect(res.status).toBe(404);
        });
    });
});
