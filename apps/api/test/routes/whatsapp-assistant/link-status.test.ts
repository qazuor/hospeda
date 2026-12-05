/**
 * HOS-2185 T-030: `GET /api/v1/protected/whatsapp-assistant/link` (spec 6.4,
 * AC-5). The status service is replaced by the in-memory store of `harness.ts`;
 * its own suite is `test/whatsapp/linking/link-status.test.ts`.
 *
 * @module test/routes/whatsapp-assistant/link-status
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    anonymousHeaders,
    guestHeaders,
    LINKED_AT,
    linkStore,
    mockEnv,
    resetHarness,
    userHeaders
} from './harness';

const { statusMock } = vi.hoisted(() => ({ statusMock: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>())
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../../src/whatsapp/linking/link-status', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/whatsapp/linking/link-status')>();
    return {
        ...original,
        getLinkStatus: async (input: { userId: string }) => {
            statusMock(input);
            const link = linkStore.link;
            if (!link) return { linked: false, phoneMasked: null, linkedAt: null };
            return {
                linked: true,
                phoneMasked: original.maskPhone({ phoneE164: link.phoneE164 }).phoneMasked,
                linkedAt: link.linkedAt
            };
        }
    };
});

const { initApp } = await import('../../../src/app.js');

const URL = '/api/v1/protected/whatsapp-assistant/link';

describe('GET /api/v1/protected/whatsapp-assistant/link', () => {
    const app = initApp();

    beforeEach(() => {
        statusMock.mockReset();
        resetHarness();
    });

    it('answers 401 without a session and reads nothing', async () => {
        // Act
        const res = await app.request(URL, { headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers 401 to the guest actor and reads nothing', async () => {
        // Act
        const res = await app.request(URL, { headers: guestHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers 404 when the assistant flag is off and reads nothing', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(404);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers linked true with the masked phone and the link date', async () => {
        // Arrange
        linkStore.link = { phoneE164: '+5493442123456', linkedAt: LINKED_AT };

        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            linkedAt: LINKED_AT.toISOString()
        });
        expect(JSON.stringify(body)).not.toContain('3442123456');
    });

    it('answers linked false with null fields when there is no link', async () => {
        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({
            linked: false,
            phoneMasked: null,
            linkedAt: null
        });
    });
});
