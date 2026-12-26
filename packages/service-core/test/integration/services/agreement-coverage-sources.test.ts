// HOS-3557: coverage of an agreement. The child covers and its payer pays, so `charged` follows the
// payer's ledger while `since` and `until` stay the child's (AC-5.4); an owner-wide add-on never
// extends a vertical the agreement governs (AC-7.8, D20 P7b); and a private plan that grants
// `featured_listing` features every listing of its vertical while the child covers (AC-14.4).
import {
    addonInstances,
    type DrizzleClient,
    eq,
    planCatalogModel,
    planVersionEntitlements
} from '@repo/db';
import { EntitlementKeyEnum, VerticalEnum } from '@repo/schemas';
import { syncListingFeatured } from '@repo/verticals';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { resolveAddonSources } from '../../../src/services/billing/coverage/addon-sources';
import { resolveSubscriptionSources } from '../../../src/services/billing/coverage/subscription-sources';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger';
import { closeServiceTestPool } from './helpers';
import {
    agreementCreatedAt,
    seedAgreementRows,
    withAgreementReads
} from './support/agreement-read-fixtures';
import {
    addonPolicyFromTx,
    frozenClock,
    seedCoverageAddon,
    seedCoverageAddonInstance,
    seedCoverageAddonProduct,
    seedCoverageManualPayment,
    seedCoveragePayment,
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures';

/** 23:30 of 2026-12-20 in Argentina, already the 21st in UTC. */
const now = new Date('2026-12-21T02:30:00.000Z');
const clock = frozenClock(now);

afterAll(closeServiceTestPool);

function subscriptionSources(tx: DrizzleClient, userId: string, vertical: VerticalEnum) {
    return resolveSubscriptionSources({
        userId,
        vertical,
        ports: { clock, payments: creditedPaymentsFromLedger },
        tx
    });
}

function addonSources(tx: DrizzleClient, userId: string, vertical: VerticalEnum) {
    return resolveAddonSources({
        userId,
        vertical,
        ports: {
            clock,
            addonPolicy: addonPolicyFromTx(tx),
            listing: async () => {
                throw new Error('no LISTING addon is seeded');
            }
        },
        tx
    });
}

/** A live `USER` add-on of the owner, compatible with accommodation and venue. */
async function seedUserAddon(tx: DrizzleClient, ownerId: string) {
    const addon = await seedCoverageAddon(tx, {
        versions: [{ validity: 'WHILE_SUBSCRIPTION_ALIVE', scopeType: 'USER' }]
    });
    const [versionId] = addon.versionIds;
    if (!versionId) throw new Error('addon version expected');
    const { productId } = await seedCoverageAddonProduct(tx, {
        addonId: addon.addonId,
        versionId,
        compatibleVerticals: [VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE]
    });
    const { instanceId } = await seedCoverageAddonInstance(tx, {
        productId,
        addonVersionId: versionId,
        ownerId
    });
    return { versionId, instanceId };
}

async function chargedOf(tx: DrizzleClient, userId: string, vertical: VerticalEnum) {
    const { sources } = await subscriptionSources(tx, userId, vertical);
    return sources.map((source) => source.charged);
}

describe('HOS-3557 a child is charged by its payer (AC-5.4)', () => {
    it('CARD: every child turns charged with the first credited payment of the payer', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { payerId, children } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }, { vertical: VerticalEnum.VENUE }]
            });
            await seedCoveragePayment(tx, { subscriptionId: payerId, status: 'FAILED' });
            const before = await subscriptionSources(tx, userId, VerticalEnum.ACCOMMODATION);

            // Act
            await seedCoveragePayment(tx, { subscriptionId: payerId, status: 'SUCCEEDED' });
            const after = await subscriptionSources(tx, userId, VerticalEnum.ACCOMMODATION);

            // Assert
            const source = {
                type: 'SUBSCRIPTION',
                reference: { kind: 'PLAN_VERSION', planVersionId: children[0]?.planVersionId },
                scope: 'VERTICAL',
                target: null,
                since: agreementCreatedAt,
                until: 'NO_KNOWN_DATE',
                floor: null
            };
            expect(before.sources).toEqual([{ ...source, charged: false }]);
            expect(after.sources).toEqual([{ ...source, charged: true }]);
            expect(await chargedOf(tx, userId, VerticalEnum.VENUE)).toEqual([true]);
        });
    });

    it('MANUAL: every child turns charged with the first registered installment', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { payerId } = await seedAgreementRows(tx, {
                userId,
                paymentMethod: 'MANUAL',
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.EXPERIENCE }, { vertical: VerticalEnum.PARTNER }]
            });
            const before = await chargedOf(tx, userId, VerticalEnum.EXPERIENCE);

            // Act
            await seedCoverageManualPayment(tx, { subscriptionId: payerId, registeredBy: userId });

            // Assert
            expect(before).toEqual([false]);
            expect(await chargedOf(tx, userId, VerticalEnum.EXPERIENCE)).toEqual([true]);
            expect(await chargedOf(tx, userId, VerticalEnum.PARTNER)).toEqual([true]);
        });
    });

    it.each([
        { paid: 'the separate subscription', agreement: [false], separate: [true] },
        { paid: 'the agreement', agreement: [true], separate: [false] }
    ])('with a separate subscription in another vertical, paying $paid charges only it', async (row) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { payerId } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });
            const separate = await seedCoverageSubscription(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                ...(await seedCoveragePlanVersion(tx, VerticalEnum.VENUE)),
                status: 'ACTIVE'
            });

            // Act
            await seedCoveragePayment(tx, {
                subscriptionId: row.paid === 'the agreement' ? payerId : separate.subscriptionId,
                status: 'SUCCEEDED'
            });

            // Assert
            expect(await chargedOf(tx, userId, VerticalEnum.ACCOMMODATION)).toEqual(row.agreement);
            expect(await chargedOf(tx, userId, VerticalEnum.VENUE)).toEqual(row.separate);
        });
    });

    it('`until` is the end of service of the child, not the one of its payer', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange: the last instant of 2026-12-31 in Argentina.
            const childEnd = new Date('2027-01-01T02:59:59.999Z');
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CANCEL_SCHEDULED',
                payerServiceEndsAt: new Date('2027-06-30T03:00:00.000Z'),
                lines: [
                    { vertical: VerticalEnum.VENUE, serviceEndsAt: childEnd },
                    { vertical: VerticalEnum.EXPERIENCE, serviceEndsAt: now }
                ]
            });

            // Act
            const venue = await subscriptionSources(tx, userId, VerticalEnum.VENUE);
            const experience = await subscriptionSources(tx, userId, VerticalEnum.EXPERIENCE);

            // Assert
            expect(venue.sources.map(({ until }) => until)).toEqual([childEnd]);
            expect(experience.sources).toEqual([]);
        });
    });

    it('a suspended child covers nothing even though its payer paid', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { payerId } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'SUSPENDED',
                lines: [{ vertical: VerticalEnum.VENUE }]
            });
            await seedCoveragePayment(tx, { subscriptionId: payerId, status: 'SUCCEEDED' });

            // Act
            const { sources } = await subscriptionSources(tx, userId, VerticalEnum.VENUE);

            // Assert
            expect(sources).toEqual([]);
        });
    });
});

describe('HOS-3557 only the private plan governs an agreement vertical (AC-7.8)', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('%s: an owner-wide add-on leaves the agreement vertical and stays in the other one', async (paymentMethod) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { versionId, instanceId } = await seedUserAddon(tx, userId);
            const before = await addonSources(tx, userId, VerticalEnum.ACCOMMODATION);
            await seedAgreementRows(tx, {
                userId,
                paymentMethod,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });
            await seedCoverageSubscription(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                ...(await seedCoveragePlanVersion(tx, VerticalEnum.VENUE)),
                status: 'ACTIVE'
            });

            // Act
            const governed = await addonSources(tx, userId, VerticalEnum.ACCOMMODATION);
            const other = await addonSources(tx, userId, VerticalEnum.VENUE);

            // Assert
            expect(before.sources).toHaveLength(1);
            expect(governed.sources).toEqual([]);
            expect(other.sources.map(({ reference, scope }) => ({ reference, scope }))).toEqual([
                { reference: { kind: 'ADDON_VERSION', addonVersionId: versionId }, scope: 'USER' }
            ]);
            const [instance] = await tx
                .select({ status: addonInstances.status, endsAt: addonInstances.endsAt })
                .from(addonInstances)
                .where(eq(addonInstances.id, instanceId));
            expect(instance).toEqual({ status: 'ACTIVE', endsAt: null });
        });
    });

    it.each([
        { status: 'PENDING_AUTHORIZATION', placed: 0 },
        { status: 'GRACE_PERIOD', placed: 0 },
        { status: 'SUSPENDED', placed: 0 },
        { status: 'CANCEL_SCHEDULED', placed: 0 },
        { status: 'CANCELLED', placed: 1 },
        { status: 'ABANDONED', placed: 1 },
        { status: 'CHARGE_DECLINED', placed: 1 }
    ])('a $status child: $placed add-on sources in its vertical', async ({ status, placed }) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedUserAddon(tx, userId);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: status,
                payerServiceEndsAt: new Date('2027-01-31T03:00:00.000Z'),
                lines: [
                    {
                        vertical: VerticalEnum.VENUE,
                        serviceEndsAt: new Date('2027-01-31T03:00:00.000Z')
                    }
                ]
            });

            // Act
            const { sources } = await addonSources(tx, userId, VerticalEnum.VENUE);

            // Assert
            expect(sources).toHaveLength(placed);
        });
    });

    it('a standalone subscription, or the agreement of another customer, does not remove it', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedUserAddon(tx, userId);
            await seedCoverageSubscription(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                ...(await seedCoveragePlanVersion(tx, VerticalEnum.VENUE)),
                status: 'ACTIVE'
            });
            const other = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId: other.userId,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.VENUE }]
            });

            // Act
            const { sources } = await addonSources(tx, userId, VerticalEnum.VENUE);

            // Assert
            expect(sources).toHaveLength(1);
        });
    });
});

describe('HOS-3557 a private plan with featured_listing (AC-14.4)', () => {
    /** Runs the real sync over the real sources and catalog of one vertical. */
    async function featuredAfterSync(
        tx: DrizzleClient,
        input: {
            readonly userId: string;
            readonly vertical: VerticalEnum.VENUE | VerticalEnum.ACCOMMODATION;
        }
    ) {
        const listings = new Map([
            ['first', false],
            ['created-later', false]
        ]);
        await syncListingFeatured({
            userId: input.userId,
            vertical: input.vertical,
            ports: {
                billing: {
                    coverage: async ({ userId, vertical }) => {
                        const { sources } = await subscriptionSources(
                            tx,
                            userId,
                            vertical as VerticalEnum
                        );
                        return { covered: sources.length > 0, sources };
                    }
                },
                reader: planCatalogModel,
                unitOfWork: {
                    runLocked: async (_args, work) =>
                        work({
                            listOwnerListings: async () =>
                                [...listings].map(([id, featured]) => ({ id, featured })),
                            setFeatured: async ({ listingId, to }) => {
                                listings.set(listingId, to);
                                return true;
                            }
                        })
                },
                afterCommit: { revalidate: vi.fn(async () => undefined) }
            }
        });
        return [...listings.values()];
    }

    it.each([
        { status: 'ACTIVE', featured: true },
        { status: 'GRACE_PERIOD', featured: true },
        { status: 'SUSPENDED', featured: false },
        { status: 'CANCELLED', featured: false }
    ])('a $status child: its listings featured = $featured', async ({ status, featured }) => {
        await withAgreementReads(async (tx) => {
            // Arrange: only the venue line folds the featured add-on.
            const { userId } = await seedCoverageUser(tx);
            const { children } = await seedAgreementRows(tx, {
                userId,
                payerStatus: status,
                lines: [{ vertical: VerticalEnum.VENUE }, { vertical: VerticalEnum.ACCOMMODATION }]
            });
            await tx.insert(planVersionEntitlements).values({
                planVersionId: children[0]?.planVersionId ?? '',
                key: EntitlementKeyEnum.FEATURED_LISTING
            });

            // Act
            const venue = await featuredAfterSync(tx, { userId, vertical: VerticalEnum.VENUE });
            const accommodation = await featuredAfterSync(tx, {
                userId,
                vertical: VerticalEnum.ACCOMMODATION
            });

            // Assert
            expect(venue).toEqual([featured, featured]);
            expect(accommodation).toEqual([false, false]);
        });
    });
});
