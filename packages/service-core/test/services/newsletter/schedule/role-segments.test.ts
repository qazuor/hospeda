import type { DynamicBlockConfig } from '@repo/schemas';
import {
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum
} from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { planRoleSegments } from '../../../../src/services/newsletter/schedule/role-segments.js';

const providers = vi.hoisted(() => ({ ids: [] as string[] }));

vi.mock('@repo/db', () => ({
    NewsletterSubscriberModel: class {
        findEligibleForCampaign = vi.fn().mockResolvedValue({ eligibleIds: ['host', 'guest'] });
        findAudienceRoles = vi.fn().mockResolvedValue([{ subscriberId: 'host', role: 'HOST' }]);
        findProviderSubscriberIds = vi.fn(async () => providers.ids);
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

it('adds the provider audience marker for a subscriber who owns a provider listing (HOS-2985)', async () => {
    providers.ids = ['guest'];
    const block: DynamicBlockConfig = {
        blockKey: 'block-one',
        entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION,
        source: NewsletterDynamicSourceEnum.NEWEST,
        count: 1,
        minItems: 1,
        ifBelowMin: NewsletterIfBelowMinEnum.HIDE_BLOCK,
        excludeRecentEditions: 0,
        fillWithRepeats: false,
        params: {}
    };
    const now = new Date('2026-12-10T13:00:00Z');

    const [locale] = await planRoleSegments({
        schedule: { id: 'schedule', name: 'Test edition', createdBy: 'owner' },
        version: {
            id: 'version',
            sendMode: 'auto',
            softCapPolicy: 'ignore',
            contentType: 'productNews',
            enabledLocales: ['en'],
            blocks: [block]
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
            // Distinct selections per audience so the two segments stay separate.
            fetchCandidates: async ({ audienceRoles }) =>
                audienceRoles?.includes('PROVIDER') ? ['provider-item'] : ['host-item'],
            revalidate: async ({ ids }) => ({ validIds: [...ids], dropped: [] }),
            loadCards: async ({ ids }) => new Map(ids.map((id) => [id, {}]))
        }
    });

    const audiences = Object.fromEntries(
        [...(locale?.segments.values() ?? [])].map(({ recipientIds, audienceRoles }) => [
            recipientIds.join(','),
            audienceRoles
        ])
    );
    expect(audiences.guest).toEqual(['PROVIDER', 'USER']);
    expect(audiences.host).toEqual(['HOST', 'USER']);
});
