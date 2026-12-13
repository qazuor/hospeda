import { beforeEach, describe, expect, it, vi } from 'vitest';
import { whatsappAssistantApi } from '@/lib/api/endpoints-protected-whatsapp-assistant';

const { getProtected, postProtected, remove } = vi.hoisted(() => ({
    getProtected: vi.fn(),
    postProtected: vi.fn(),
    remove: vi.fn()
}));
vi.mock('@/lib/api/client', () => ({
    apiClient: { getProtected, postProtected, delete: remove }
}));

const BASE = '/api/v1/protected/whatsapp-assistant';

const VALID_CODE = {
    code: 'HOS-AB12-CD34',
    expiresAt: '2026-12-05T15:00:00.000Z',
    waMeUrl: 'https://wa.me/5493442000000?text=HOS-AB12-CD34'
};

const VALID_STATUS = {
    linked: true,
    phoneMasked: '+54 ••• 3456',
    linkedAt: '2026-12-01T12:00:00.000Z',
    hasAccess: true,
    addonAvailable: false,
    usage: { count: 4, limit: 'unlimited', remaining: 'unlimited', period: null, terms: [] }
};

const apiFailure = ({ status, reason }: { status: number; reason?: string }) => ({
    ok: false,
    error: { status, message: 'x', ...(reason ? { reason } : {}) }
});

describe('whatsappAssistantApi.createLinkCode', () => {
    beforeEach(() => vi.clearAllMocks());

    it('should POST to link-code with credentials and parse the code', async () => {
        // Arrange
        postProtected.mockResolvedValue({ ok: true, data: VALID_CODE });

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(postProtected).toHaveBeenCalledTimes(1);
        expect(postProtected).toHaveBeenCalledWith({ path: `${BASE}/link-code` });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.data.code).toBe('HOS-AB12-CD34');
            expect(result.data.expiresAt).toBeInstanceOf(Date);
            expect(result.data.waMeUrl).toBe(VALID_CODE.waMeUrl);
        }
    });

    it('should accept a null waMeUrl', async () => {
        // Arrange
        postProtected.mockResolvedValue({ ok: true, data: { ...VALID_CODE, waMeUrl: null } });

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(result.ok && result.data.waMeUrl).toBeNull();
    });

    it('should map 404 (feature flag off) to a disabled failure', async () => {
        // Arrange
        postProtected.mockResolvedValue(apiFailure({ status: 404 }));

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'disabled', error: { status: 404 } });
    });

    it('should map 409 (already linked) to an already-linked failure', async () => {
        // Arrange
        postProtected.mockResolvedValue(
            apiFailure({ status: 409, reason: 'WHATSAPP_ALREADY_LINKED' })
        );

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'already-linked' });
    });

    it('should map a schema mismatch to an invalid-response failure', async () => {
        // Arrange
        postProtected.mockResolvedValue({ ok: true, data: { ...VALID_CODE, code: 'nope' } });

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'invalid-response' });
    });

    it('should map any other API failure to a generic error', async () => {
        // Arrange
        postProtected.mockResolvedValue(apiFailure({ status: 500 }));

        // Act
        const result = await whatsappAssistantApi.createLinkCode();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'error', error: { status: 500 } });
    });
});

describe('whatsappAssistantApi.getLinkStatus', () => {
    beforeEach(() => vi.clearAllMocks());

    it('should GET the link status with credentials and parse it', async () => {
        // Arrange
        getProtected.mockResolvedValue({ ok: true, data: VALID_STATUS });

        // Act
        const result = await whatsappAssistantApi.getLinkStatus({});

        // Assert
        expect(getProtected).toHaveBeenCalledWith({
            path: `${BASE}/link`,
            cookieHeader: undefined
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.data.linked).toBe(true);
            expect(result.data.linkedAt).toBeInstanceOf(Date);
            expect(result.data.usage).toEqual(VALID_STATUS.usage);
        }
    });

    it('should forward the SSR cookie header', async () => {
        // Arrange
        getProtected.mockResolvedValue({ ok: true, data: VALID_STATUS });

        // Act
        await whatsappAssistantApi.getLinkStatus({ cookieHeader: 'session=abc' });

        // Assert
        expect(getProtected).toHaveBeenCalledWith({
            path: `${BASE}/link`,
            cookieHeader: 'session=abc'
        });
    });

    it('should map 404 (feature flag off) to a disabled failure', async () => {
        // Arrange
        getProtected.mockResolvedValue(apiFailure({ status: 404 }));

        // Act
        const result = await whatsappAssistantApi.getLinkStatus({});

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'disabled' });
    });

    it('should map a schema mismatch to an invalid-response failure', async () => {
        // Arrange
        getProtected.mockResolvedValue({ ok: true, data: { linked: 'yes' } });

        // Act
        const result = await whatsappAssistantApi.getLinkStatus({});

        // Assert
        expect(result).toMatchObject({
            ok: false,
            kind: 'invalid-response',
            error: { status: 502, code: 'INVALID_RESPONSE' }
        });
    });

    it('should map any other API failure to a generic error', async () => {
        // Arrange
        getProtected.mockResolvedValue(apiFailure({ status: 401 }));

        // Act
        const result = await whatsappAssistantApi.getLinkStatus({});

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'error', error: { status: 401 } });
    });
});

describe('whatsappAssistantApi.unlink', () => {
    beforeEach(() => vi.clearAllMocks());

    it('should DELETE the link and succeed on the empty 204 body', async () => {
        // Arrange
        remove.mockResolvedValue({ ok: true, data: null });

        // Act
        const result = await whatsappAssistantApi.unlink();

        // Assert
        expect(remove).toHaveBeenCalledWith({ path: `${BASE}/link` });
        expect(result).toEqual({ ok: true, data: undefined });
    });

    it('should map 404 to a not-linked failure, not to a disabled one', async () => {
        // Arrange
        remove.mockResolvedValue(apiFailure({ status: 404 }));

        // Act
        const result = await whatsappAssistantApi.unlink();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'not-linked', error: { status: 404 } });
    });

    it('should map any other API failure to a generic error', async () => {
        // Arrange
        remove.mockResolvedValue(apiFailure({ status: 500 }));

        // Act
        const result = await whatsappAssistantApi.unlink();

        // Assert
        expect(result).toMatchObject({ ok: false, kind: 'error', error: { status: 500 } });
    });
});
