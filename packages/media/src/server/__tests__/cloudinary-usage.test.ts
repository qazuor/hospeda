import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudinaryProvider } from '../cloudinary.provider.js';
import { parseCloudinaryUsage, UnreadableUsageReportError } from '../cloudinary-usage.js';
import { supportsUsageReport } from '../types.js';

const { mockUsage } = vi.hoisted(() => ({ mockUsage: vi.fn() }));

vi.mock('cloudinary', () => ({
    v2: {
        config: vi.fn(),
        url: vi.fn(),
        uploader: { upload_stream: vi.fn(), destroy: vi.fn() },
        api: { delete_resources_by_prefix: vi.fn(), ping: vi.fn(), usage: mockUsage }
    }
}));

const CONFIG = { cloudName: 'test-cloud', apiKey: 'k', apiSecret: 's' };

describe('parseCloudinaryUsage (HOS-2952)', () => {
    it('reads the credit block of a credit-based plan', () => {
        // Arrange
        const raw = {
            plan: 'Free',
            last_updated: '2026-12-08',
            credits: { usage: 4.24, limit: 25, used_percent: 16.96 }
        };

        // Act
        const report = parseCloudinaryUsage({ raw });

        // Assert
        expect(report).toEqual({
            creditsUsed: 4.24,
            creditsLimit: 25,
            usedPercent: 16.96,
            plan: 'Free',
            providerUpdatedAt: '2026-12-08'
        });
    });

    it('computes the percentage when the provider omits used_percent', () => {
        const report = parseCloudinaryUsage({ raw: { credits: { usage: 20, limit: 25 } } });

        expect(report.usedPercent).toBe(80);
        expect(report.plan).toBeNull();
        expect(report.providerUpdatedAt).toBeNull();
    });

    it.each([
        ['a non-object', 'nope'],
        ['null', null],
        ['no credits block', { plan: 'Legacy', bandwidth: { usage: 1 } }],
        ['a zero limit', { credits: { usage: 1, limit: 0 } }],
        ['a string usage', { credits: { usage: '4', limit: 25 } }]
    ])('refuses %s instead of reading it as 0 %% used', (_label, raw) => {
        expect(() => parseCloudinaryUsage({ raw })).toThrow(UnreadableUsageReportError);
    });
});

describe('CloudinaryProvider.getUsage (HOS-2952)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is detected as a usage-reporting provider', () => {
        expect(supportsUsageReport(new CloudinaryProvider(CONFIG))).toBe(true);
    });

    it('returns the parsed report', async () => {
        mockUsage.mockResolvedValue({ credits: { usage: 5, limit: 25, used_percent: 20 } });

        const report = await new CloudinaryProvider(CONFIG).getUsage();

        expect(report.usedPercent).toBe(20);
        expect(mockUsage).toHaveBeenCalledTimes(1);
    });

    it('rethrows an SDK rejection with a sanitized message carrying the http code', async () => {
        mockUsage.mockRejectedValue({ error: { message: 'Rate limit exceeded', http_code: 420 } });

        await expect(new CloudinaryProvider(CONFIG).getUsage()).rejects.toThrow(
            'Cloudinary usage request failed: Rate limit exceeded (http_code=420)'
        );
    });
});
