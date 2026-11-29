import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { describe, expect, it, vi } from 'vitest';
import {
    type AiQuotaBalancePorts,
    readAiQuotaBalances,
    toAiQuotaBalance
} from '../../src/services/ai-quota-balance';

const USER_ID = '00000000-0000-4000-8000-000000000099';
const NOW = new Date('2026-11-20T15:00:00.000Z');

const snapshot = (vertical: VerticalEnum, entries: { key: string; value: number }[]) =>
    rehydrateEffectiveSet({
        version: 1,
        userId: USER_ID,
        vertical,
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: entries.map(({ key, value }) => ({ key, value, strategy: 'MAX' as const }))
    });

describe('toAiQuotaBalance', () => {
    it('returns unlimited for the catalog sentinel', () => {
        expect(toAiQuotaBalance({ used: 41, limit: UNLIMITED_LIMIT_VALUE })).toEqual({
            kind: 'unlimited',
            used: 41
        });
    });

    it('returns unlimited for Infinity', () => {
        expect(toAiQuotaBalance({ used: 2, limit: Number.POSITIVE_INFINITY })).toEqual({
            kind: 'unlimited',
            used: 2
        });
    });

    it('returns metered with limit 0 for a zero limit', () => {
        expect(toAiQuotaBalance({ used: 0, limit: 0 })).toEqual({
            kind: 'metered',
            used: 0,
            limit: 0,
            remaining: 0
        });
    });

    it('computes remaining for a normal balance', () => {
        expect(toAiQuotaBalance({ used: 3, limit: 10 })).toEqual({
            kind: 'metered',
            used: 3,
            limit: 10,
            remaining: 7
        });
    });

    it('AC-2.4: clamps remaining to 0 when used exceeds the limit', () => {
        expect(toAiQuotaBalance({ used: 20, limit: 10 })).toEqual({
            kind: 'metered',
            used: 20,
            limit: 10,
            remaining: 0
        });
    });
});

describe('readAiQuotaBalances', () => {
    it('tourist: reads one effective set, sums the chat features by consumer and search by user', async () => {
        // Arrange
        const effectiveSet = vi.fn(async ({ vertical }: { vertical: VerticalEnum }) =>
            snapshot(vertical, [
                { key: 'max_ai_chat_consumer_per_month', value: 10 },
                { key: 'max_ai_search_per_month', value: UNLIMITED_LIMIT_VALUE }
            ])
        );
        const count = vi.fn(async ({ features }: { features: readonly string[] }) =>
            features.includes('search') ? 41 : 3
        );
        const ports = { effectiveSet, count } as unknown as AiQuotaBalancePorts;

        // Act
        const result = await readAiQuotaBalances({
            userId: USER_ID,
            scope: 'tourist',
            now: NOW,
            ports
        });

        // Assert
        expect(result).toEqual({
            period: {
                startsAt: '2026-11-01T03:00:00.000Z',
                resetsAt: '2026-12-01T03:00:00.000Z',
                timeZone: 'America/Argentina/Buenos_Aires'
            },
            tourist: {
                chat: { kind: 'metered', used: 3, limit: 10, remaining: 7 },
                search: { kind: 'unlimited', used: 41 }
            }
        });
        expect(effectiveSet).toHaveBeenCalledTimes(1);
        expect(effectiveSet).toHaveBeenCalledWith({
            userId: USER_ID,
            vertical: VerticalEnum.TOURIST
        });
        expect(count).toHaveBeenCalledWith({
            userId: USER_ID,
            features: ['chat', 'chat_venue', 'chat_experience'],
            keyedBy: 'consumer',
            now: NOW
        });
        expect(count).toHaveBeenCalledWith({
            userId: USER_ID,
            features: ['search'],
            keyedBy: 'user',
            now: NOW
        });
        expect(result.owner).toBeUndefined();
    });

    it('tourist: an absent limit reads as 0 (metered, limit 0)', async () => {
        const ports = {
            effectiveSet: async ({ vertical }: { vertical: VerticalEnum }) =>
                snapshot(vertical, []),
            count: async () => 0
        } as unknown as AiQuotaBalancePorts;

        const result = await readAiQuotaBalances({
            userId: USER_ID,
            scope: 'tourist',
            now: NOW,
            ports
        });

        expect(result.tourist?.chat).toEqual({ kind: 'metered', used: 0, limit: 0, remaining: 0 });
    });

    it('owner: reports only the verticals where ai_chat is granted, per-vertical feature and key', async () => {
        // Arrange: accommodation (limit 50) and venue entitled; experience is not.
        const byVertical: Record<string, ReturnType<typeof snapshot>> = {
            [VerticalEnum.ACCOMMODATION]: snapshot(VerticalEnum.ACCOMMODATION, [
                { key: 'ai_chat', value: 1 },
                { key: 'max_ai_chat_per_month', value: 50 }
            ]),
            [VerticalEnum.VENUE]: snapshot(VerticalEnum.VENUE, [
                { key: 'ai_chat', value: 1 },
                { key: 'max_ai_chat_venue_per_month', value: UNLIMITED_LIMIT_VALUE }
            ]),
            [VerticalEnum.EXPERIENCE]: snapshot(VerticalEnum.EXPERIENCE, [
                { key: 'max_ai_chat_experience_per_month', value: 5 }
            ])
        };
        const count = vi.fn(async ({ features }: { features: readonly string[] }) =>
            features[0] === 'chat' ? 12 : 7
        );
        const ports = {
            effectiveSet: async ({ vertical }: { vertical: VerticalEnum }) => byVertical[vertical],
            count
        } as unknown as AiQuotaBalancePorts;

        // Act
        const result = await readAiQuotaBalances({
            userId: USER_ID,
            scope: 'owner',
            now: NOW,
            ports
        });

        // Assert
        expect(result.owner).toEqual([
            {
                vertical: 'accommodation',
                limitKey: 'max_ai_chat_per_month',
                balance: { kind: 'metered', used: 12, limit: 50, remaining: 38 }
            },
            {
                vertical: 'venue',
                limitKey: 'max_ai_chat_venue_per_month',
                balance: { kind: 'unlimited', used: 7 }
            }
        ]);
        expect(count).not.toHaveBeenCalledWith(
            expect.objectContaining({ features: ['chat_experience'] })
        );
        expect(count).toHaveBeenCalledWith(
            expect.objectContaining({ features: ['chat_venue'], keyedBy: 'user' })
        );
        expect(result.tourist).toBeUndefined();
    });

    it('owner: an owner with no entitlement anywhere gets an empty list', async () => {
        const ports = {
            effectiveSet: async ({ vertical }: { vertical: VerticalEnum }) =>
                snapshot(vertical, []),
            count: vi.fn()
        } as unknown as AiQuotaBalancePorts;

        const result = await readAiQuotaBalances({
            userId: USER_ID,
            scope: 'owner',
            now: NOW,
            ports
        });

        expect(result.owner).toEqual([]);
        expect(ports.count).not.toHaveBeenCalled();
    });
});
