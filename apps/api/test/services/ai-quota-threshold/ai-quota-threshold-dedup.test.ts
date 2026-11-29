import { describe, expect, it, vi } from 'vitest';

// The app's setup mocks @repo/db wholesale; the key builder and model are pure/injected here.
vi.mock('@repo/db', async () => vi.importActual('@repo/db'));

import { buildAiQuotaThresholdDedupKey } from '../../../src/services/ai-quota-threshold/ai-quota-threshold-dedup.js';

const BASE = {
    ownerId: '11111111-1111-4111-8111-111111111111',
    vertical: 'accommodation',
    threshold: 80,
    limit: 50,
    monthLabel: '2026-11-01'
} as const;

describe('buildAiQuotaThresholdDedupKey', () => {
    it('is stable for the same owner, vertical, threshold, limit and month (AC-6.1)', () => {
        // Arrange / Act
        const first = buildAiQuotaThresholdDedupKey(BASE);
        const second = buildAiQuotaThresholdDedupKey({ ...BASE });

        // Assert
        expect(first).toBe(second);
        expect(first).toBe(
            `${BASE.ownerId}|ai_chat_quota_threshold|aiquota:accommodation:80-50:2026-11-01`
        );
    });

    it.each([
        ['month (AC-6.4)', { monthLabel: '2026-12-01' }],
        ['vertical (AC-6.5)', { vertical: 'venue' }],
        ['threshold', { threshold: 100 }],
        ['limit (AC-6.4b)', { limit: 500 }],
        ['owner', { ownerId: '22222222-2222-4222-8222-222222222222' }]
    ] as const)('differs when the %s differs', (_name, override) => {
        expect(buildAiQuotaThresholdDedupKey({ ...BASE, ...override })).not.toBe(
            buildAiQuotaThresholdDedupKey(BASE)
        );
    });

    it('keeps the limit-200 key unaffected by a limit-500 key (AC-6.4b)', () => {
        const at200 = buildAiQuotaThresholdDedupKey({ ...BASE, limit: 200 });
        buildAiQuotaThresholdDedupKey({ ...BASE, limit: 500 });
        expect(buildAiQuotaThresholdDedupKey({ ...BASE, limit: 200 })).toBe(at200);
    });

    it('does not collide when the limit digits could be read as a threshold', () => {
        expect(buildAiQuotaThresholdDedupKey({ ...BASE, threshold: 80, limit: 100 })).not.toBe(
            buildAiQuotaThresholdDedupKey({ ...BASE, threshold: 100, limit: 80 })
        );
    });
});
