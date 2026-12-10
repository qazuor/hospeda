import type { DynamicBlockConfig } from '@repo/schemas';
import {
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum
} from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { planRoleSegments } from '../../../../src/services/newsletter/schedule/role-segments.js';

vi.mock('@repo/db', () => ({
    NewsletterSubscriberModel: class {
        findEligibleForCampaign = vi.fn().mockResolvedValue({ eligibleIds: ['host', 'guest'] });
        findAudienceRoles = vi.fn().mockResolvedValue([{ subscriberId: 'host', role: 'HOST' }]);
    }
}));

it.each([
    { name: 'swapped placement', host: [['x'], ['y']], guest: [['y'], ['x']] },
    { name: 'hidden duplicate block', host: [['x'], ['x']], guest: [['x'], []] }
])('keeps resolutions separate for $name', async ({ host, guest }) => {
    const blocks: DynamicBlockConfig[] = ['block-one', 'block-two'].map((blockKey) => ({
        blockKey,
        entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION,
        source: NewsletterDynamicSourceEnum.NEWEST,
        count: 1,
        minItems: 1,
        ifBelowMin: NewsletterIfBelowMinEnum.HIDE_BLOCK,
        excludeRecentEditions: 0,
        fillWithRepeats: false,
        params: {}
    }));
    const now = new Date('2026-12-10T13:00:00Z');

    const [locale] = await planRoleSegments({
        schedule: { id: 'schedule', name: 'Test edition', createdBy: 'owner' },
        version: {
            id: 'version',
            sendMode: 'auto',
            softCapPolicy: 'ignore',
            contentType: 'productNews',
            enabledLocales: ['en'],
            blocks
        },
        bodies: [
            {
                locale: 'en',
                publicName: 'Updates',
                subject: 'Updates',
                bodyJson: { type: 'doc', content: [] }
            }
        ],
        slotAt: now,
        now,
        history: [],
        editionPorts: new Map(),
        port: {
            fetchCandidates: async ({ block, audienceRoles }) =>
                (audienceRoles?.includes('HOST') ? host : guest)[
                    block.blockKey === 'block-one' ? 0 : 1
                ] ?? [],
            revalidate: async ({ ids }) => ({ validIds: [...ids], dropped: [] }),
            loadCards: async ({ ids }) => new Map(ids.map((id) => [id, {}]))
        }
    });

    expect(locale?.segments.size).toBe(2);
    expect(
        Object.fromEntries(
            [...(locale?.segments.values() ?? [])].map(({ recipientIds, resolution }) => [
                recipientIds.join(','),
                resolution.blocks.map(({ hidden, itemIds }) => (hidden ? [] : itemIds))
            ])
        )
    ).toEqual({ host, guest });
});
