import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum as Entity,
    NewsletterDynamicSourceEnum as Source
} from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { DrizzleDynamicSource } from '../../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import type { PartnerPresencePort } from '../../../../src/services/newsletter/dynamic/dynamic-source.port.js';
import { createMockDrizzleTx } from './mock-drizzle.js';

const now = new Date('2026-12-19T12:00:00.000Z');

function block(entityType: Entity, source: Source = Source.NEWEST) {
    return DynamicBlockConfigSchema.parse({
        blockKey: 'content-block',
        entityType,
        source,
        count: 12,
        params: {},
        minItems: 1,
        ifBelowMin: 'skip_run',
        excludeRecentEditions: 0,
        fillWithRepeats: false
    });
}

function goldPort(ownerIds: readonly string[]): PartnerPresencePort {
    return {
        goldOwnerIds: vi.fn(
            async ({ ownerUserIds }: { readonly ownerUserIds: readonly string[] }) =>
                new Set(ownerUserIds.filter((id) => ownerIds.includes(id)))
        )
    };
}

describe('POST dynamic source with a mocked database', () => {
    it('uses the requested limit and preserves ranked ids', async () => {
        const { tx, queries } = createMockDrizzleTx([[{ id: 'post-b' }, { id: 'post-a' }]]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        const result = await port.fetchCandidates({
            block: block(Entity.POST),
            now,
            excludeIds: ['post-excluded'],
            limit: 2
        });

        expect(result).toEqual(['post-b', 'post-a']);
        expect(queries[0]?.limit).toHaveBeenCalledWith(2);
    });

    it('revalidates with stable dropped reasons', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'valid',
                    deletedAt: null,
                    destinationId: null,
                    eligible: true,
                    publiclyVisible: true
                },
                {
                    id: 'deleted',
                    deletedAt: now,
                    destinationId: null,
                    eligible: false,
                    publiclyVisible: false
                },
                {
                    id: 'private',
                    deletedAt: null,
                    destinationId: null,
                    eligible: false,
                    publiclyVisible: false
                }
            ]
        ]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        const result = await port.revalidate({
            block: block(Entity.POST),
            ids: ['valid', 'deleted', 'private', 'missing'],
            now
        });

        expect(result).toEqual({
            validIds: ['valid'],
            dropped: [
                { id: 'deleted', reason: 'deleted' },
                { id: 'private', reason: 'not_published' },
                { id: 'missing', reason: 'deleted' }
            ]
        });
    });

    it('reports a public-visibility loss before a destination mismatch', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'private',
                    deletedAt: null,
                    destinationId: 'another-destination',
                    eligible: false,
                    publiclyVisible: false
                }
            ]
        ]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });
        const configured = {
            ...block(Entity.POST),
            params: { destinationId: crypto.randomUUID() }
        };

        const result = await port.revalidate({ block: configured, ids: ['private'], now });

        expect(result.dropped).toEqual([{ id: 'private', reason: 'not_published' }]);
    });
});

describe('PARTNER dynamic source with mocked database and presence port', () => {
    it('fails closed without a presence port', async () => {
        const { tx, select } = createMockDrizzleTx([]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        expect(
            await port.fetchCandidates({
                block: block(Entity.PARTNER),
                now,
                excludeIds: [],
                limit: 1
            })
        ).toEqual([]);
        expect(
            await port.revalidate({ block: block(Entity.PARTNER), ids: ['partner'], now })
        ).toEqual({ validIds: [], dropped: [{ id: 'partner', reason: 'not_published' }] });
        expect(select).not.toHaveBeenCalled();
    });

    it('over-fetches bounded windows until a gold partner fills the limit', async () => {
        const silver = Array.from({ length: 20 }, (_, index) => ({
            id: `silver-${index}`,
            ownerUserId: 'silver-owner'
        }));
        const { tx, queries } = createMockDrizzleTx([
            silver,
            [{ id: 'gold', ownerUserId: 'gold-owner' }]
        ]);
        const partnerPresence = goldPort(['gold-owner']);
        const port = new DrizzleDynamicSource({
            siteUrl: 'https://example.com',
            ctx: { tx },
            partnerPresence
        });

        const result = await port.fetchCandidates({
            block: block(Entity.PARTNER),
            now,
            excludeIds: [],
            limit: 1
        });

        expect(result).toEqual(['gold']);
        expect(queries).toHaveLength(2);
        expect(queries[0]?.offset).toHaveBeenCalledWith(0);
        expect(queries[1]?.offset).toHaveBeenCalledWith(20);
        expect(partnerPresence.goldOwnerIds).toHaveBeenCalledTimes(2);
        expect(partnerPresence.goldOwnerIds).toHaveBeenNthCalledWith(1, {
            ownerUserIds: ['silver-owner']
        });
    });

    it('uses the same gold filter during revalidation', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'gold',
                    ownerUserId: 'gold-owner',
                    deletedAt: null,
                    eligible: true,
                    publiclyVisible: true
                },
                {
                    id: 'silver',
                    ownerUserId: 'silver-owner',
                    deletedAt: null,
                    eligible: true,
                    publiclyVisible: true
                },
                {
                    id: 'moderated',
                    ownerUserId: 'gold-owner',
                    deletedAt: null,
                    eligible: false,
                    publiclyVisible: false
                }
            ]
        ]);
        const port = new DrizzleDynamicSource({
            siteUrl: 'https://example.com',
            ctx: { tx },
            partnerPresence: goldPort(['gold-owner'])
        });

        const result = await port.revalidate({
            block: block(Entity.PARTNER),
            ids: ['gold', 'silver', 'moderated'],
            now
        });

        expect(result.validIds).toEqual(['gold']);
        expect(result.dropped).toEqual([
            { id: 'silver', reason: 'not_published' },
            { id: 'moderated', reason: 'not_published' }
        ]);
    });
});
