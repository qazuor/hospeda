/**
 * HOS-2705: the weekly VIP digest and the «Solo VIP» pause sweep know experience promotions.
 *
 * Before this, an experience promotion would have been linked to the accommodation section
 * and resolved to no place; here each target type maps to its own public section.
 */
import type { ActiveVipPromotionRow } from '@repo/db';
import { OwnerPromotionEntityTypeEnum, VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runVipOnlyPromotionsPause } from '../../src/cron/jobs/vip-only-promotions-pause.job';
import { buildPlaceUrl } from '../../src/services/vip-promotions-digest.helpers';

const mocks = vi.hoisted(() => ({
    findFirstActivatedBetween: vi.fn(),
    findPublicPlaces: vi.fn()
}));

vi.mock('@repo/db', async (importActual) => ({
    ...(await importActual<typeof import('@repo/db')>()),
    ownerPromotionTouristModel: {
        findFirstActivatedBetween: mocks.findFirstActivatedBetween,
        findPublicPlaces: mocks.findPublicPlaces
    }
}));

const { readWeekPromotions } = await import('../../src/services/vip-promotions-digest.selection');

const EXPERIENCE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-16T12:00:00.000Z');

beforeEach(() => vi.clearAllMocks());

describe('buildPlaceUrl', () => {
    it.each([
        [OwnerPromotionEntityTypeEnum.ACCOMMODATION, 'alojamientos'],
        [OwnerPromotionEntityTypeEnum.VENUE, 'comer-y-salir'],
        [OwnerPromotionEntityTypeEnum.EXPERIENCE, 'experiencias']
    ])('links a %s promotion to its own public section', (entityType, section) => {
        // Act
        const { url } = buildPlaceUrl({
            siteUrl: 'https://hospeda.test/',
            locale: 'es',
            entityType,
            slug: 'el-lugar'
        });

        // Assert
        expect(url).toBe(`https://hospeda.test/es/${section}/el-lugar/`);
    });
});

describe('readWeekPromotions', () => {
    it('resolves the place of an experience promotion from the experience ids', async () => {
        // Arrange
        mocks.findFirstActivatedBetween.mockResolvedValue({
            items: [{ id: 'p1', entityType: 'experience', entityId: EXPERIENCE_ID }],
            total: 1
        });
        mocks.findPublicPlaces.mockResolvedValue({
            accommodations: new Map(),
            venues: new Map(),
            experiences: new Map([[EXPERIENCE_ID, { slug: 'kayak', name: 'Kayak' }]])
        });

        // Act
        const { rows } = await readWeekPromotions({
            from: NOW,
            to: NOW,
            now: NOW,
            limit: 10
        });

        // Assert
        expect(mocks.findPublicPlaces).toHaveBeenCalledWith({
            accommodationIds: [],
            venueIds: [],
            experienceIds: [EXPERIENCE_ID]
        });
        expect(rows[0]?.place).toEqual({ slug: 'kayak', name: 'Kayak' });
    });
});

describe('runVipOnlyPromotionsPause', () => {
    it('reads the key of an experience promotion in the EXPERIENCE vertical', async () => {
        // Arrange
        const active: ActiveVipPromotionRow[] = [
            { id: 'x1', ownerId: 'owner', entityType: 'experience', title: 'Kayak VIP' }
        ];
        const holdsVipOnlyKey = vi.fn(async () => false);
        const pause = vi.fn(async ({ ids }: { readonly ids: readonly string[] }) => [...ids]);

        // Act
        const output = await runVipOnlyPromotionsPause({
            now: NOW,
            deps: {
                findActiveVipPromotions: async () => active,
                holdsVipOnlyKey,
                pause,
                readRecipients: async ({ ids }) =>
                    ids.map((id) => ({ id, email: 'o@x.test', name: id, settings: {} })),
                send: async () => ({ delivered: true }),
                siteUrl: 'https://hospeda.test'
            }
        });

        // Assert
        expect(holdsVipOnlyKey).toHaveBeenCalledWith({
            userId: 'owner',
            vertical: VerticalEnum.EXPERIENCE
        });
        expect(output.paused).toBe(1);
    });
});
