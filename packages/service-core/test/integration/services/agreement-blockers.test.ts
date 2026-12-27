import { addonInstances, type DrizzleClient, eq, subscriptions, venues } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { findAgreementBlockers } from '../../../src/services/billing/agreement/find-agreement-blockers.ts';
import { driftChild, seedAgreement } from './agreement-fixtures.ts';
import {
    closeServiceTestPool,
    seedAccommodation,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers.ts';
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
async function seedComplement(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly status?: string }
) {
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            class: 'COMPLEMENTO',
            vertical: VENUE,
            paymentMethod: 'CARD',
            status: input.status ?? 'ACTIVE',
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
        readonly status?: string;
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
        status: input.status ?? 'ACTIVE',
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

    it('D18: includeTouristIfVip never adds a tourist permanent grant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: signer } = await seedCoverageUser(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: signer,
                anchors: [{ vertical: 'tourist' }]
            });
            expect(await blockers({ tx, userId, includeTouristIfVip: true })).toEqual([]);
        });
    });

    it('D18: includeTouristIfVip never adds a tourist addon', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: targetOwnerId } = await seedCoverageUser(tx);
            const targetId = await seedOrdinarySubscription(tx, {
                userId: targetOwnerId,
                vertical: 'tourist',
                status: 'ACTIVE'
            });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                complementSubscriptionId: complementId,
                targetId
            });
            expect(await blockers({ tx, userId, includeTouristIfVip: true })).toEqual([]);
        });
    });

    it('verticals [] returns empty even with includeTouristIfVip', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            await seedOrdinarySubscription(tx, { userId, vertical: 'tourist', status: 'ACTIVE' });
            expect(
                await blockers({ tx, userId, verticals: [], includeTouristIfVip: true })
            ).toEqual([]);
        });
    });

    // Literal on purpose: a status dropped from the live set must fail here.
    it.each([
        'PENDING_AUTHORIZATION',
        'ACTIVE',
        'GRACE_PERIOD',
        'PAUSED',
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ])('blocks a live subscription in status %s', async (status) => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const subscriptionId = await seedOrdinarySubscription(tx, {
                userId,
                vertical: VENUE,
                status
            });
            expect(await blockers({ tx, userId })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: subscriptionId,
                    vertical: VENUE,
                    status,
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('ignores another user live permanent grant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: other } = await seedCoverageUser(tx);
            const { userId: signer } = await seedCoverageUser(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: other,
                grantedBy: signer,
                anchors: [{ vertical: VENUE }]
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('ignores a permanent grant in another vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: signer } = await seedCoverageUser(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: signer,
                anchors: [{ vertical: 'accommodation' }]
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('ignores another user live addon', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: other } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            const complementId = await seedComplement(tx, { userId: other });
            await seedScopedAddon(tx, {
                ownerId: other,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('ignores a non-live addon instance', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId,
                status: 'CANCELLED'
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('blocks a PENDING_AUTHORIZATION addon instance', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId,
                status: 'PENDING_AUTHORIZATION'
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

    it('ignores an ended COMPLEMENTO', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            const complementId = await seedComplement(tx, { userId, status: 'CANCELLED' });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('ignores a LISTING addon over a deleted listing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { venueId } = await seedVenue(tx, { venueId: crypto.randomUUID() });
            await tx.update(venues).set({ deletedAt: new Date() }).where(eq(venues.id, venueId));
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: venueId
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('blocks a LISTING addon over an accommodation listing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { accommodationId } = await seedAccommodation(tx, {
                accommodationId: crypto.randomUUID()
            });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: accommodationId
            });
            expect(await blockers({ tx, userId, verticals: ['accommodation'] })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: complementId,
                    vertical: 'accommodation',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('blocks a LISTING addon over an experience listing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { experienceId } = await seedExperience(tx, {
                experienceId: crypto.randomUUID()
            });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                complementSubscriptionId: complementId,
                targetId: experienceId
            });
            expect(await blockers({ tx, userId, verticals: ['experience'] })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: complementId,
                    vertical: 'experience',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]);
        });
    });

    it('ignores an addon whose scope targets a vertical outside the requested ones', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { userId: targetOwnerId } = await seedCoverageUser(tx);
            const targetId = await seedOrdinarySubscription(tx, {
                userId: targetOwnerId,
                vertical: 'accommodation',
                status: 'ACTIVE'
            });
            const complementId = await seedComplement(tx, { userId });
            await seedScopedAddon(tx, {
                ownerId: userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                complementSubscriptionId: complementId,
                targetId
            });
            expect(await blockers({ tx, userId })).toEqual([]);
        });
    });

    it('AC-8.7: at offer with CARD, children of an ACTIVE payer DO block (no double charge)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: VENUE }] });
            expect(await blockers({ tx, userId: f.userId })).toEqual([
                {
                    kind: 'SUBSCRIPTION',
                    id: f.childIds[0],
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: 'AGREEMENT'
                }
            ]);
        });
    });

    it('AC-3.9: at authorize, children of a CANCEL_SCHEDULED payer still block', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: VENUE }]
            });
            const g = await seedAgreement({
                tx,
                userId: f.userId,
                state: 'PENDING',
                lines: [{ vertical: 'accommodation' }]
            });
            const result = await blockers({
                tx,
                userId: f.userId,
                at: 'AUTHORIZE',
                versionId: g.versionId
            });
            expect(result).toEqual([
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

    it('with two live payers, each version skips only its own children (no double charge)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const a = await seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: VENUE }] });
            const b = await seedAgreement({
                tx,
                userId: a.userId,
                state: 'PENDING',
                lines: [{ vertical: 'accommodation' }]
            });
            const idsFor = async (
                exclusion:
                    | { readonly at: 'AUTHORIZE'; readonly versionId: string }
                    | { readonly at: 'OFFER'; readonly replacingVersionId: string }
            ) => {
                const rows = await blockers({
                    tx,
                    userId: a.userId,
                    verticals: [VENUE, 'accommodation'],
                    ...exclusion
                });
                return rows.map((row) => row.id);
            };

            // Both versions are asked in one transaction: a payer read that ignored
            // the version would answer the same payer twice and fail one of the two.
            expect({
                a: await idsFor({ at: 'AUTHORIZE', versionId: a.versionId }),
                b: await idsFor({ at: 'AUTHORIZE', versionId: b.versionId })
            }).toEqual({ a: b.childIds, b: a.childIds });
            expect({
                a: await idsFor({ at: 'OFFER', replacingVersionId: a.versionId }),
                b: await idsFor({ at: 'OFFER', replacingVersionId: b.versionId })
            }).toEqual({ a: b.childIds, b: a.childIds });
        });
    });

    it('a dead payer of the version excludes nothing: its live child still blocks', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ABANDONED', lines: [{ vertical: VENUE }] });
            const childId = f.childIds[0];
            if (!childId) throw new Error('agreement child fixture missing');
            await driftChild({ tx, childId, status: 'ACTIVE' });
            const expected = [
                {
                    kind: 'SUBSCRIPTION',
                    id: childId,
                    vertical: VENUE,
                    status: 'ACTIVE',
                    paymentMethod: 'AGREEMENT'
                }
            ];
            expect(
                await blockers({ tx, userId: f.userId, at: 'AUTHORIZE', versionId: f.versionId })
            ).toEqual(expected);
            expect(
                await blockers({ tx, userId: f.userId, replacingVersionId: f.versionId })
            ).toEqual(expected);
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
