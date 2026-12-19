import { type DrizzleClient, entityViews, partners, users } from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum as Entity,
    NewsletterDynamicSourceEnum as Source
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { DrizzleDynamicSource } from '../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import type { PartnerPresencePort } from '../../../src/services/newsletter/dynamic/dynamic-source.port.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';

const now = new Date('2026-12-19T12:00:00.000Z');
const logoUrl = 'https://images.example.com/logo.png';

async function seedPartner(
    tx: DrizzleClient,
    input: {
        readonly slug: string;
        readonly createdAt?: Date;
        readonly owner?: boolean;
        readonly moderated?: boolean;
        readonly revoked?: boolean;
        readonly deleted?: boolean;
        readonly logo?: string | null;
    } = { slug: crypto.randomUUID() }
) {
    const id = crypto.randomUUID();
    const ownerUserId = input.owner === false ? null : crypto.randomUUID();
    if (ownerUserId) {
        await tx.insert(users).values({
            id: ownerUserId,
            email: `${input.slug}@example.com`,
            displayName: input.slug,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        });
    }
    await tx.insert(partners).values({
        id,
        slug: input.slug,
        name: input.slug,
        description: `${input.slug} description`,
        logoUrl: input.logo === undefined ? logoUrl : input.logo,
        ownerUserId,
        presenceModerated: input.moderated ?? false,
        lifecycleState: input.revoked ? 'INACTIVE' : 'ACTIVE',
        revokedAt: input.revoked ? now : null,
        deletedAt: input.deleted ? now : null,
        createdAt: input.createdAt ?? now
    });
    return { id, ownerUserId };
}

function config(source: Source, destinationId?: string) {
    return DynamicBlockConfigSchema.parse({
        blockKey: 'partner-block',
        entityType: Entity.PARTNER,
        source,
        count: 12,
        params: { windowDays: 30, ...(destinationId ? { destinationId } : {}) },
        minItems: 1,
        ifBelowMin: 'skip_run',
        excludeRecentEditions: 0,
        fillWithRepeats: false
    });
}

function fakeGoldPort(goldOwners: readonly string[]): PartnerPresencePort {
    return {
        goldOwnerIds: async ({ ownerUserIds }) =>
            new Set(ownerUserIds.filter((id) => goldOwners.includes(id)))
    };
}

afterAll(closeServiceTestPool);

describe('real newsletter PARTNER queries', () => {
    it('filters gold presence in sources, revalidation and cards', async () => {
        await withServiceTestTransaction(async (tx) => {
            const newest = await seedPartner(tx, {
                slug: 'gold-new',
                createdAt: new Date('2026-12-18T00:00:00.000Z')
            });
            const oldest = await seedPartner(tx, {
                slug: 'gold-old',
                createdAt: new Date('2026-12-17T00:00:00.000Z'),
                logo: 'http://images.example.com/unsafe.png'
            });
            const silver = await seedPartner(tx, { slug: 'silver' });
            const moderated = await seedPartner(tx, { slug: 'moderated', moderated: true });
            const ownerless = await seedPartner(tx, { slug: 'ownerless', owner: false });
            const revoked = await seedPartner(tx, { slug: 'revoked', revoked: true });
            const deleted = await seedPartner(tx, { slug: 'deleted', deleted: true });
            const goldOwners = [newest.ownerUserId, oldest.ownerUserId].filter((id) => id !== null);
            const port = new DrizzleDynamicSource({
                siteUrl: 'https://example.com',
                ctx: { tx },
                partnerPresence: fakeGoldPort(goldOwners)
            });
            const withoutPort = new DrizzleDynamicSource({
                siteUrl: 'https://example.com',
                ctx: { tx }
            });
            await tx.insert(entityViews).values([
                {
                    entityType: 'PARTNER',
                    entityId: newest.id,
                    visitorHash: 'partner-new-1',
                    viewedAt: now
                },
                {
                    entityType: 'PARTNER',
                    entityId: newest.id,
                    visitorHash: 'partner-new-2',
                    viewedAt: now
                },
                {
                    entityType: 'PARTNER',
                    entityId: oldest.id,
                    visitorHash: 'partner-old',
                    viewedAt: now
                },
                {
                    entityType: 'PARTNER',
                    entityId: silver.id,
                    visitorHash: 'partner-silver',
                    viewedAt: now
                }
            ]);
            const fetch = (source: Source, excludeIds: string[] = [], limit = 12) =>
                port.fetchCandidates({ block: config(source), now, excludeIds, limit });

            expect(await fetch(Source.NEWEST)).toEqual([newest.id, oldest.id]);
            expect(await fetch(Source.NEWEST, [newest.id], 1)).toEqual([oldest.id]);
            expect(await fetch(Source.MOST_VIEWED)).toEqual([newest.id, oldest.id]);
            expect(
                await port.fetchCandidates({
                    block: config(Source.NEWEST, crypto.randomUUID()),
                    now,
                    excludeIds: [],
                    limit: 12
                })
            ).toEqual([]);
            expect(
                await withoutPort.fetchCandidates({
                    block: config(Source.NEWEST),
                    now,
                    excludeIds: [],
                    limit: 12
                })
            ).toEqual([]);

            const ids = [newest.id, silver.id, moderated.id, ownerless.id, revoked.id, deleted.id];
            const revalidated = await port.revalidate({ block: config(Source.NEWEST), ids, now });
            expect(revalidated.validIds).toEqual([newest.id]);
            expect(revalidated.dropped).toContainEqual({ id: silver.id, reason: 'not_published' });
            expect(revalidated.dropped).toContainEqual({ id: revoked.id, reason: 'not_published' });
            expect(revalidated.dropped).toContainEqual({ id: deleted.id, reason: 'deleted' });
            expect(
                await withoutPort.revalidate({ block: config(Source.NEWEST), ids, now })
            ).toEqual({
                validIds: [],
                dropped: ids.map((id) => ({ id, reason: 'not_published' }))
            });

            const cards = await port.loadCards({
                entityType: Entity.PARTNER,
                ids: [...ids, oldest.id],
                locales: ['es', 'en', 'pt']
            });
            expect([...cards.keys()]).toEqual([newest.id, oldest.id]);
            expect(cards.get(newest.id)?.en).toEqual({
                name: 'gold-new',
                summary: 'gold-new description',
                imageUrl: logoUrl,
                url: 'https://example.com/en/partners/gold-new/'
            });
            expect(cards.get(oldest.id)?.es?.imageUrl).toBeNull();
        });
    });
});
