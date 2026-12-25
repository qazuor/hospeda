/**
 * HOS-2185 T-030: `POST /api/v1/protected/whatsapp-assistant/link-code`
 * (spec 6.4 steps 1-2, AC-5). The linking service is replaced by the in-memory
 * store of `harness.ts`; its own suite is `test/whatsapp/linking/link-service.test.ts`.
 *
 * @module test/routes/whatsapp-assistant/link-code
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACTOR_ID,
    anonymousHeaders,
    guestHeaders,
    LINK_CODE,
    LINK_CODE_EXPIRES_AT,
    linkStore,
    mockEnv,
    resetHarness,
    userHeaders
} from './harness';

const { issueMock } = vi.hoisted(() => ({ issueMock: vi.fn() }));

// The real `ServiceError`: the global setup swaps it for a stand-in the route
// error handler does not recognise, which would turn every thrown error into a 500.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>())
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../../src/whatsapp/linking/link-service', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/whatsapp/linking/link-service')>();
    return {
        ...original,
        issueLinkCode: async (input: { userId: string; now: Date }) => {
            issueMock(input);
            if (linkStore.link) throw new original.WhatsappAlreadyLinkedError();
            return { code: LINK_CODE, expiresAt: LINK_CODE_EXPIRES_AT };
        }
    };
});

const { initApp } = await import('../../../src/app.js');

const URL = '/api/v1/protected/whatsapp-assistant/link-code';

describe('POST /api/v1/protected/whatsapp-assistant/link-code', () => {
    const app = initApp();

    beforeEach(() => {
        issueMock.mockReset();
        resetHarness();
    });

    it('answers 401 without a session and issues nothing', async () => {
        // Act
        const res = await app.request(URL, { method: 'POST', headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(issueMock).not.toHaveBeenCalled();
    });

    it('answers 401 to the guest actor and issues nothing', async () => {
        // Act
        const res = await app.request(URL, { method: 'POST', headers: guestHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(issueMock).not.toHaveBeenCalled();
    });

    it('answers 404 when the assistant flag is off and issues nothing', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

        // Act
        const res = await app.request(URL, { method: 'POST', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(404);
        expect(issueMock).not.toHaveBeenCalled();
    });

    it('still answers 401 (not 404) to a guest while the flag is off', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

        // Act
        const res = await app.request(URL, { method: 'POST', headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
    });

    it('issues a code for the session user with its expiry and the wa.me link', async () => {
        // Act
        const res = await app.request(URL, { method: 'POST', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data).toEqual({
            code: LINK_CODE,
            expiresAt: LINK_CODE_EXPIRES_AT.toISOString(),
            waMeUrl: `https://wa.me/5493442000000?text=${LINK_CODE}`,
            assistantPhone: '+5493442000000'
        });
        expect(issueMock).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR_ID }));
    });

    it('answers the code with waMeUrl null when the display phone is not configured', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_DISPLAY_PHONE = undefined;

        // Act
        const res = await app.request(URL, { method: 'POST', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.data.code).toBe(LINK_CODE);
        expect(body.data.waMeUrl).toBeNull();
        expect(body.data.assistantPhone).toBeNull();
    });

    it('answers the assistant number formatted for people (HOS-3236)', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_DISPLAY_PHONE = '+5493435431234';

        // Act
        const res = await app.request(URL, { method: 'POST', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.data.assistantPhone).toBe('+54 9 343 543-1234');
        expect(body.data.waMeUrl).toBe(`https://wa.me/5493435431234?text=${LINK_CODE}`);
    });

    it('answers 409 ALREADY_EXISTS when the user already has an active link', async () => {
        // Arrange
        linkStore.link = { phoneE164: '+5493442123456', linkedAt: new Date() };

        // Act
        const res = await app.request(URL, { method: 'POST', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(409);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('ALREADY_EXISTS');
    });
});
