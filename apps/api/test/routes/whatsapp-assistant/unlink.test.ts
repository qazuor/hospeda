/**
 * HOS-2185 T-030: `DELETE /api/v1/protected/whatsapp-assistant/link` (spec 6.4
 * step 5, AC-5). Unlinking revokes the active link; with no active link the
 * route answers 404 (error contract: a resource that does not exist, the same
 * answer as disconnecting an AI assistant the user never connected).
 *
 * @module test/routes/whatsapp-assistant/unlink
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACTOR_ID,
    anonymousHeaders,
    guestHeaders,
    LINKED_AT,
    linkStore,
    mockEnv,
    resetHarness,
    userHeaders
} from './harness';

const { unlinkMock } = vi.hoisted(() => ({ unlinkMock: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>())
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
// The status read also reports usage (T-049); its suite is link-status.test.ts.
vi.mock('../../../src/whatsapp/gate/whatsapp-usage-status', () => ({
    getWhatsAppUsageStatus: async () => ({
        hasAccess: true,
        addonAvailable: false,
        usage: {
            count: 0,
            limit: 300,
            remaining: 300,
            period: { kind: 'calendar_month', endsAt: '2027-01-01T03:00:00.000Z' },
            terms: []
        }
    })
}));
vi.mock('../../../src/whatsapp/linking/link-status', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/whatsapp/linking/link-status')>();
    return {
        ...original,
        getLinkStatus: async () => {
            const link = linkStore.link;
            if (!link) return { linked: false, phoneMasked: null, linkedAt: null };
            return {
                linked: true,
                phoneMasked: original.maskPhone({ phoneE164: link.phoneE164 }).phoneMasked,
                linkedAt: link.linkedAt
            };
        },
        unlinkPhone: async (input: { userId: string; now: Date }) => {
            unlinkMock(input);
            if (!linkStore.link) return { unlinked: false };
            linkStore.link = null;
            return { unlinked: true };
        }
    };
});

const { initApp } = await import('../../../src/app.js');

const URL = '/api/v1/protected/whatsapp-assistant/link';

describe('DELETE /api/v1/protected/whatsapp-assistant/link', () => {
    const app = initApp();

    beforeEach(() => {
        unlinkMock.mockReset();
        resetHarness();
        linkStore.link = { phoneE164: '+5493442123456', linkedAt: LINKED_AT };
    });

    it('answers 401 without a session and revokes nothing', async () => {
        // Act
        const res = await app.request(URL, { method: 'DELETE', headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(unlinkMock).not.toHaveBeenCalled();
        expect(linkStore.link).not.toBeNull();
    });

    it('answers 401 to the guest actor and revokes nothing', async () => {
        // Act
        const res = await app.request(URL, { method: 'DELETE', headers: guestHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(unlinkMock).not.toHaveBeenCalled();
    });

    it('answers 404 when the assistant flag is off and revokes nothing', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

        // Act
        const res = await app.request(URL, { method: 'DELETE', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(404);
        expect(unlinkMock).not.toHaveBeenCalled();
        expect(linkStore.link).not.toBeNull();
    });

    it('revokes the active link of the session user and answers 204', async () => {
        // Act
        const res = await app.request(URL, { method: 'DELETE', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(204);
        expect(unlinkMock).toHaveBeenCalledWith(expect.objectContaining({ userId: ACTOR_ID }));
        expect(linkStore.link).toBeNull();
    });

    it('answers unlinked on the next status read after an unlink', async () => {
        // Act
        await app.request(URL, { method: 'DELETE', headers: userHeaders() });
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(200);
        expect((await res.json()).data.linked).toBe(false);
    });

    it('answers 404 NOT_FOUND when there is no active link', async () => {
        // Arrange
        linkStore.link = null;

        // Act
        const res = await app.request(URL, { method: 'DELETE', headers: userHeaders() });

        // Assert
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });
});
