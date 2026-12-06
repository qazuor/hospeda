import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { resolveWhatsAppQuota } from '../../../src/whatsapp/gate/whatsapp-quota-resolver';

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';
const NOW = new Date('2026-12-05T12:00:00Z');

type VerticalFixture = { readonly access: boolean; readonly limit?: number };

/** Builds fake ports: an effective-set reader plus a spy-able monthly counter. */
function makeDeps(args: {
    readonly byVertical: Partial<Record<VerticalEnum, VerticalFixture>>;
    readonly count?: number;
}) {
    const effectiveSet = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const fixture = args.byVertical[vertical];
        return {
            entitlements: {
                get: ({ key }: { key: string }) =>
                    key === ENTITLEMENT && fixture?.access ? 1 : undefined
            },
            limits: {
                get: ({ key }: { key: string }) => (key === LIMIT ? fixture?.limit : undefined)
            }
        } as never;
    });
    const getMonthlyCallCount = vi.fn(async () => args.count ?? 0);
    return { deps: { effectiveSet, getMonthlyCallCount }, effectiveSet, getMonthlyCallCount };
}

describe('resolveWhatsAppQuota', () => {
    it('returns the single vertical limit when access exists in one vertical', async () => {
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } },
            count: 12
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result).toEqual({
            hasAccess: true,
            limit: 300,
            count: 12,
            verticalsWithAccess: [VerticalEnum.ACCOMMODATION]
        });
    });

    it('sums the limits of every vertical with access (300 + 100 = 400)', async () => {
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: 100 }
            }
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.limit).toBe(400);
        expect(result.verticalsWithAccess).toEqual([
            VerticalEnum.ACCOMMODATION,
            VerticalEnum.VENUE
        ]);
    });

    it('ignores a limit row in a vertical without access', async () => {
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.EXPERIENCE]: { access: false, limit: 500 }
            }
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.limit).toBe(300);
        expect(result.verticalsWithAccess).toEqual([VerticalEnum.ACCOMMODATION]);
    });

    it('treats a vertical with access but no limit row as contributing 0', async () => {
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true },
                [VerticalEnum.VENUE]: { access: true, limit: 100 }
            }
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.limit).toBe(100);
    });

    it('reports no access (limit 0) when no vertical grants the entitlement', async () => {
        const { deps, getMonthlyCallCount } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: false, limit: 300 } },
            count: 7
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result).toEqual({
            hasAccess: false,
            limit: 0,
            count: 0,
            verticalsWithAccess: []
        });
        expect(getMonthlyCallCount).not.toHaveBeenCalled();
    });

    it('returns unlimited when any vertical with access is unlimited', async () => {
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: UNLIMITED_LIMIT_VALUE }
            }
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.limit).toBe('unlimited');
        expect(result.hasAccess).toBe(true);
    });

    it('does not let an unlimited limit without access leak into the result', async () => {
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: false, limit: UNLIMITED_LIMIT_VALUE }
            }
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.limit).toBe(300);
    });

    it('uses ONE counter per person over the whatsapp_assistant feature, regardless of vertical', async () => {
        const { deps, getMonthlyCallCount } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: 100 }
            },
            count: 42
        });

        const result = await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(result.count).toBe(42);
        expect(getMonthlyCallCount).toHaveBeenCalledTimes(1);
        expect(getMonthlyCallCount).toHaveBeenCalledWith({
            userId: 'u1',
            features: ['whatsapp_assistant'],
            now: NOW
        });
    });

    it('reads the effective set at most once per vertical', async () => {
        const { deps, effectiveSet } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: 100 },
                [VerticalEnum.EXPERIENCE]: { access: true, limit: 50 }
            }
        });

        await resolveWhatsAppQuota({ userId: 'u1', now: NOW, deps });

        expect(effectiveSet).toHaveBeenCalledTimes(3);
    });
});
