import { addonInstances, type DrizzleClient, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { findAgreementBlockers } from '../../../src/services/billing/agreement/find-agreement-blockers.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, seedVenue, withServiceTestTransaction } from './helpers.ts';
import {
    seedCoverageAddon,
    seedCoverageAddonProduct,
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.ts';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.ts';

afterAll(closeServiceTestPool);

const VENUE = 'venue';

function blockers(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly verticals?: readonly string[];
    readonly includeTouristIfVip?: boolean;
    readonly at?: 'OFFER' | 'AUTHORIZE';
    readonly paymentMethod?: 'CARD' | 'MANUAL';
    readonly versionId?: string;
    readonly replacingVersionId?: string;
}) {
    return findAgreementBlockers({
        tx: input.tx,
        userId: input.userId,
        verticals: input.verticals ?? [VENUE],
        includeTouristIfVip: input.includeTouristIfVip ?? false,
        at: input.at ?? 'OFFER',
        paymentMethod: input.paymentMethod ?? 'CARD',
        versionId: input.versionId,
        replacingVersionId: input.replacingVersionId
    });
}

async function seedOrdinarySubscription(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly vertical: string; readonly status: string }
) {
    const { planVersionId, billingOptionId } = await seedCoveragePlanVersion(tx, input.vertical);
    const { subscriptionId } = await seedCoverageSubscription(tx, {
        userId: input.userId,
        vertical: input.vertical,
        planVersionId,
        billingOptionId,
        status: input.status
    });
    return subscriptionId;
}

/** A live `COMPLEMENTO` subscription, without anchoring it to an addon product. */
async function seedComplement(tx: DrizzleClient, input: { readonly userId: string }) {
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            class: 'COMPLEMENTO',
            vertical: VENUE,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            createdAt: new Date('2026-10-01T10:00:00.000Z')
        })
        .returning({ id: subscriptions.id });
    if (!row) throw new Error('complement fixture missing');
    return row.id;
}

async function seedScopedAddon(
    tx: DrizzleClient,
    input: {
        readonly ownerId: string;
        readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
        readonly complementSubscriptionId: string;
        readonly targetId: string | null;
    }
) {
    const { addonId, versionIds } = await seedCoverageAddon(tx, {
        versions: [{ validity: 'WHILE_SUBSCRIPTION_ALIVE', scopeType: input.scopeType }]
    });
    const versionId = versionIds[0];
    if (!versionId) throw new Error('addon version fixture missing');
    const { productId } = await seedCoverageAddonProduct(tx, {
        addonId,
        versionId,
        compatibleVerticals: [VENUE]
    });
    await tx.insert(addonInstances).values({
        productId,
        addonVersionId: versionId,
        ownerId: input.ownerId,
        targetId: input.targetId,
        status: 'ACTIVE',
        startsAt: new Date('2026-10-03T10:00:00.000Z'),
        endsAt: null,
        complementSubscriptionId: input.complementSubscriptionId,
        createdAt: new Date('2026-10-03T09:00:00.000Z')
    });
    return versionId;
}

describe('findAgreementBlockers (HOS-3397)', () => {
    it('returns nothing for no verticals, without reading', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            expect(
                await findAgreementBlockers({
                    tx,
                    userId,
                    verticals: [],
                    includeTouristIfVip: false,
                    at: 'OFFER',
                    paymentMethod: 'CARD'
                })
            ).toEqual([]);
        });
    });

    it('blocks a live subscription of a requested vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const subscriptionId = await seedOrdinarySubscription(tx, {
                userId,
                vertical: VENUE,
                status: 'ACTIVE'
            });
            expect(await blockers({ tx, userId })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: subscriptionId,
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('ignores ended, other-user and other-vertical subscriptions', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: otherUserId } = await seedCoverageUser(tx);
            await seedOrdinarySubscription(tx, { userId, vertical: VENUE, status: 'CANCELLED' });
            await seedOrdinarySubscription(tx, {
                userId,
                vertical: 'accommodation',
                status: 'ACTIVE'
            });
            await seedOrdinarySubscription(tx, {
                userId: otherUserId,
                vertical: VENUE,
                status: 'ACTIVE'
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('blocks a live permanent grant and ignores a revoked one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: signer } = await seedCoverageUser(tx);
            const { grantId } = await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: signer,
                anchors: [{ vertical: VENUE }]
            });
            expect(await blockers({ tx, userId })).toEqual([
                {
                    kind: 'PERMANENT_GRANT',
                    id: grantId,
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: null
                }
            ]);
        });
    });

    it('ignores a revoked permanent grant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: signer } = await seedCoverageUser(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: signer,
                anchors: [{ vertical: VENUE }],
                revoked: true
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('AC-1.7: at offer with CARD, children of a CANCEL_SCHEDULED payer are not blocking', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: VENUE }]
            });
            expect(await blockers({ tx, userId: f.userId })).toEqual([]);
            expect(
                await blockers({ tx, userId: f.userId, at: 'OFFER', paymentMethod: 'MANUAL' })
            ).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: f.childIds[0],
                    vertical: VENUE,
                    status: 'CANCEL_SCHEDULED',
                    paymentMethod: 'AGREEMENT'
                }
            ]);
        });
    });

    it('AC-3.10: at authorize, children of the version being authorized are not blocking', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: VENUE }]
            });
            expect(
                await blockers({ tx, userId: f.userId, at: 'AUTHORIZE', versionId: f.versionId })
            ).toEqual([]);
            await expect(blockers({ tx, userId: f.userId, at: 'AUTHORIZE' })).rejects.toThrow(
                'versionId'
            );
        });
    });

    it('AC-8.15: children of the version being replaced are not blocking', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: VENUE }]
            });
            expect(
                await blockers({
                    tx,
                    userId: f.userId,
                    replacingVersionId: f.versionId
                })
            ).toEqual([]);
        });
    });

    it('D18: a live tourist PRINCIPAL blocks only when includeTouristIfVip', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const subscriptionId = await seedOrdinarySubscription(tx, {
                userId,
                vertical: 'tourist',
                status: 'ACTIVE'
            });
            expect(await blockers({ tx, userId, includeTouristIfVip: false })).toEqual([]);
            expect(await blockers({ tx, userId, includeTouristIfVip: true })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: subscriptionId,
                    vertical: 'tourist',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('blocks a LISTING-scope complement whose listing is in a line vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId
            });
            expect(await blockers({ tx, userId })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: complementId,
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('blocks a VERTICAL_SUBSCRIPTION-scope complement targeting a line vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            // The target subscription belongs to another user, so it is not a live
            // commitment of the customer: only the addon's scope blocks the line.
            const { userId: targetOwnerId } = await seedCoverageUser(tx);
            const targetId = await seedOrdinarySubscription(tx, {
                userId: targetOwnerId,
                vertical: VENUE,
                status: 'ACTIVE'
            });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                complementSubscriptionId: complementId,
                targetId
            });
            const result = await blockers({ tx, userId });
            expect(result).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: complementId,
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('never blocks a USER-scope complement, whatever its subscription vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'USER',
                complementSubscriptionId: complementId,
                targetId: null
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('sorts blockers deterministically by vertical, then id', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            await seedOrdinarySubscription(tx, { userId, vertical: VENUE, status: 'ACTIVE' });
            await seedOrdinarySubscription(tx, {
                userId,
                vertical: 'accommodation',
                status: 'ACTIVE'
            });
            const result = await blockers({
                tx,
                userId,
                verticals: ['accommodation', VENUE]
            });
            expect(result.map((row) => row.vertical)).toEqual(['accommodation', VENUE]);
        });
    });
});
