import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { getWhatsAppUsageStatus } from '../../../src/whatsapp/gate/whatsapp-usage-status';

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';
const NOW = new Date('2027-01-01T02:30:00Z'); // 2026-12-31 23:30 in Argentina

type VerticalFixture = { readonly access: boolean; readonly limit?: number };

/** Fake ports: an effective-set reader plus a spy-able monthly counter. */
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
    const countMonthlyAttributed = vi.fn(async () => args.count ?? 0);
    return {
        deps: {
            effectiveSet,
            trials: { findTrial: vi.fn(async () => null) },
            consumption: { countMonthlyAttributed, countTrialAttributed: vi.fn(async () => 0) }
        },
        countMonthlyAttributed
    };
}

describe('getWhatsAppUsageStatus', () => {
    it('reports count and limit of a single vertical with access', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } },
            count: 12
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps });

        // Assert
        expect(status).toEqual({
            hasAccess: true,
            addonAvailable: false,
            usage: { count: 12, limit: 300 }
        });
    });

    it('sums the limit across two verticals', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: 100 }
            },
            count: 7
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps });

        // Assert
        expect(status.usage).toEqual({ count: 7, limit: 400 });
    });

    it('reports an unlimited plan as limit "unlimited"', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 2147483647 } },
            count: 41
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps });

        // Assert
        expect(status).toEqual({
            hasAccess: true,
            addonAvailable: false,
            usage: { count: 41, limit: 'unlimited' }
        });
    });

    it('reports no access as 0 of 0 with the add-on available', async () => {
        // Arrange
        const { deps, countMonthlyAttributed } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: false, limit: 300 } },
            count: 99
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps });

        // Assert
        expect(status).toEqual({
            hasAccess: false,
            addonAvailable: true,
            usage: { count: 0, limit: 0 }
        });
        expect(countMonthlyAttributed).not.toHaveBeenCalled();
    });

    it('counts interaction rows only (feature whatsapp_assistant, never the step feature) in the month of now', async () => {
        // Arrange
        const { deps, countMonthlyAttributed } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } }
        });

        // Act
        await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps });

        // Assert
        expect(countMonthlyAttributed).toHaveBeenCalledTimes(1);
        // Argentina month of NOW (Dec 31 23:30 local): [Dec 1 03:00Z, Jan 1 03:00Z)
        expect(countMonthlyAttributed).toHaveBeenCalledWith({
            userId: 'u1',
            from: new Date('2026-12-01T03:00:00.000Z'),
            to: new Date('2027-01-01T03:00:00.000Z')
        });
    });
});
