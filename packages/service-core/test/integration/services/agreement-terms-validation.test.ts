import {
    agreements,
    agreementVersions,
    billingOptions,
    type DrizzleClient,
    eq,
    plans,
    planVersions,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import { PROVIDER_AMOUNT_FLOOR_MINOR, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { previewAgreementOffer } from '../../../src/services/billing/agreement/preview-agreement-offer.service.ts';
import {
    assertAgreementTermsValid,
    validateAgreementTerms
} from '../../../src/services/billing/agreement/validate-agreement-terms.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.ts';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.ts';
import { nextPlanVersionRank } from './support/plan-version-rank.ts';

afterAll(closeServiceTestPool);

const VENUE = 'venue' as const;

/** Seeds a plan and one version in the given visibility and currentness. */
async function seedPlanVersion(
    tx: DrizzleClient,
    input: {
        readonly vertical: string;
        readonly visibility?: 'PUBLIC' | 'PRIVATE';
        readonly current?: boolean;
        readonly inheritsTouristVip?: boolean;
    }
): Promise<string> {
    const visibility = input.visibility ?? 'PRIVATE';
    let originPlanId: string | null = null;
    if (visibility === 'PRIVATE') {
        const [origin] = await tx
            .insert(plans)
            .values({
                vertical: input.vertical,
                slug: crypto.randomUUID(),
                name: 'Public origin'
            })
            .returning({ id: plans.id });
        originPlanId = origin?.id ?? null;
    }
    const [plan] = await tx
        .insert(plans)
        .values({
            vertical: input.vertical,
            slug: crypto.randomUUID(),
            name: 'Plan',
            visibility,
            ...(originPlanId ? { originPlanId } : {})
        })
        .returning({ id: plans.id });
    if (!plan) throw new Error('plan fixture missing');
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: input.vertical,
            visibility,
            rank: 0,
            sellable: false,
            current: input.current ?? true,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: input.inheritsTouristVip ?? false
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('plan version fixture missing');
    return version.id;
}

/** Seeds a live PRINCIPAL whose plan version inherits Tourist VIP (D18). */
async function seedVipPrincipal(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly vertical: string }
): Promise<{ readonly subscriptionId: string }> {
    const [plan] = await tx
        .insert(plans)
        .values({ vertical: input.vertical, slug: crypto.randomUUID(), name: 'VIP plan' })
        .returning({ id: plans.id });
    if (!plan) throw new Error('VIP plan fixture missing');
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: input.vertical,
            visibility: 'PUBLIC',
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: true
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('VIP version fixture missing');
    const [option] = await tx
        .insert(billingOptions)
        .values({ planVersionId: version.id, cycle: 'monthly', amount: 100_000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('VIP option fixture missing');
    const { subscriptionId } = await seedCoverageSubscription(tx, {
        userId: input.userId,
        vertical: input.vertical,
        planVersionId: version.id,
        billingOptionId: option.id,
        status: 'ACTIVE'
    });
    return { subscriptionId };
}

/** Seeds an account with an exact email and returns its id. */
async function seedAccountWithEmail(tx: DrizzleClient, email: string): Promise<string> {
    const [user] = await tx
        .insert(users)
        .values({
            slug: crypto.randomUUID(),
            email,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('account fixture missing');
    return user.id;
}

/** Writes a custom `billing.agreementDefaults` row for the transaction. */
async function seedAgreementDefaults(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly maxChargeMinor: number }
): Promise<void> {
    await tx.insert(platformSettings).values({
        key: 'billing.agreementDefaults',
        value: {
            defaultGraceDays: 10,
            maxChargeMinor: input.maxChargeMinor,
            linkExpiryDays: 14,
            applyingStaleHours: 24
        },
        updatedBy: input.userId
    });
}

/** A valid CARD monthly offer over one private venue line. */
const terms = (overrides: Partial<AgreementVersionTerms> = {}): AgreementVersionTerms => ({
    paymentMethod: 'CARD',
    cycle: 'monthly',
    amountMinor: 50_000,
    graceDays: 5,
    lines: [
        { vertical: VerticalEnum.VENUE, planVersionId: '00000000-0000-4000-8000-000000000001' }
    ],
    items: [],
    ...overrides
});

describe('validateAgreementTerms and preview (HOS-3366)', () => {
    it('AC-1.1: a valid offer has no problems, no blockers and the preview is valid', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const validated = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                at: 'OFFER'
            });
            expect(validated.problems).toEqual([]);
            expect(validated.blocking).toEqual([]);
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.valid).toBe(true);
            expect(preview.problems).toEqual([]);
        });
    });

    it('AC-1.1: a NEW customer with a fresh email previews with no writes', async () => {
        await withServiceTestTransaction(async (tx) => {
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const before = await tx.select().from(agreements);
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: {
                    kind: 'NEW',
                    email: 'fresh@example.test',
                    name: 'Fresh',
                    customerAsked: true
                }
            });
            expect(preview.valid).toBe(true);
            expect(await tx.select().from(agreements)).toEqual(before);
        });
    });

    it('AC-1.3: maxChargeMinor comes from the setting, floor and cap both bound CARD', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const cap = 90_000;
            await seedAgreementDefaults(tx, { userId, maxChargeMinor: cap });
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });

            const belowFloor = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
                    amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR - 1
                }),
                at: 'OFFER'
            });
            expect(belowFloor.problems.map((p) => p.code)).toEqual([
                'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            ]);

            const aboveCap = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
                    amountMinor: cap + 1
                }),
                at: 'OFFER'
            });
            expect(aboveCap.problems.map((p) => p.code)).toEqual(['AGREEMENT_AMOUNT_OUT_OF_RANGE']);

            const atCap = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
                    amountMinor: cap
                }),
                at: 'OFFER'
            });
            expect(atCap.problems).toEqual([]);
        });
    });

    it('AC-1.3: the submit throws the amount reason once, with no details', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const cap = 90_000;
            await seedAgreementDefaults(tx, { userId, maxChargeMinor: cap });
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
                    amountMinor: cap + 1
                }),
                at: 'OFFER'
            });
            expect(() => assertAgreementTermsValid(result)).toThrowError(
                expect.objectContaining({
                    code: 'VALIDATION_ERROR',
                    reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
                })
            );
        });
    });

    it('AC-1.8: grace days at or beyond the shortest cycle are refused', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
                    graceDays: 28
                }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_GRACE_NOT_BELOW_CYCLE']);
        });
    });

    it('reports AGREEMENT_NO_LINES for an empty lines set', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [] }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_NO_LINES']);
        });
    });

    it('reports AGREEMENT_LINE_NOT_PRIVATE for a public version or a missing one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const publicVersionId = await seedPlanVersion(tx, {
                vertical: VENUE,
                visibility: 'PUBLIC'
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: publicVersionId }]
                }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_LINE_NOT_PRIVATE']);

            const missing = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: crypto.randomUUID() }]
                }),
                at: 'OFFER'
            });
            expect(missing.problems.map((p) => p.code)).toEqual(['AGREEMENT_LINE_NOT_PRIVATE']);
        });
    });

    it('reports AGREEMENT_LINE_NOT_CURRENT for a private non-current version', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const staleVersionId = await seedPlanVersion(tx, {
                vertical: VENUE,
                current: false
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: staleVersionId }]
                }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_LINE_NOT_CURRENT']);
        });
    });

    it('AC-1.9: a tourist line plus an inheriting line is redundant', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const touristVersionId = await seedPlanVersion(tx, { vertical: 'tourist' });
            const venueVersionId = await seedPlanVersion(tx, {
                vertical: VENUE,
                inheritsTouristVip: true
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [
                        { vertical: VerticalEnum.TOURIST, planVersionId: touristVersionId },
                        { vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }
                    ]
                }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_TOURIST_VIP_REDUNDANT']);
        });
    });

    it('AC-1.9: a tourist line plus a live outside VIP principal carries its id', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { subscriptionId } = await seedVipPrincipal(tx, { userId, vertical: VENUE });
            const touristVersionId = await seedPlanVersion(tx, { vertical: 'tourist' });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.TOURIST, planVersionId: touristVersionId }]
                }),
                at: 'OFFER'
            });
            expect(result.problems).toEqual([
                {
                    code: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
                    vertical: 'tourist',
                    params: { inheritingSubscriptionId: subscriptionId }
                }
            ]);
        });
    });

    it('AC-1.7: a live subscription warns the offer and is a single 409 at authorize', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const { planVersionId: blockingVersionId, billingOptionId } =
                await seedCoveragePlanVersion(tx, VENUE);
            const { subscriptionId } = await seedCoverageSubscription(tx, {
                userId,
                vertical: VENUE,
                planVersionId: blockingVersionId,
                billingOptionId,
                status: 'ACTIVE'
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                at: 'OFFER'
            });
            expect(result.problems).toEqual([]);
            expect(result.blocking).toEqual([]);
            const row = {
                kind: 'SUBSCRIPTION',
                id: subscriptionId,
                vertical: VENUE,
                status: 'ACTIVE',
                paymentMethod: 'CARD'
            };
            expect(result.warnings.map((warning) => warning.row)).toEqual([row]);
            expect(() => assertAgreementTermsValid(result)).not.toThrow();
            const atAuthorize = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                at: 'AUTHORIZE',
                versionId: crypto.randomUUID()
            });
            expect(atAuthorize.blocking).toEqual([row]);
            expect(() => assertAgreementTermsValid(atAuthorize)).toThrowError(
                expect.objectContaining({
                    code: 'ALREADY_EXISTS',
                    reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                })
            );
        });
    });

    it('AC-1.5: a live grant warns the offer and is a 409 grant reason at authorize', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const { grantId } = await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: userId,
                anchors: [{ vertical: VENUE }]
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                at: 'OFFER'
            });
            expect(result.problems).toEqual([]);
            expect(result.blocking).toEqual([]);
            const row = {
                kind: 'PERMANENT_GRANT',
                id: grantId,
                vertical: VENUE,
                status: 'ACTIVE',
                paymentMethod: null
            };
            expect(result.warnings.map((warning) => warning.row)).toEqual([row]);
            const atAuthorize = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                at: 'AUTHORIZE',
                versionId: crypto.randomUUID()
            });
            expect(atAuthorize.blocking).toEqual([row]);
            expect(() => assertAgreementTermsValid(atAuthorize)).toThrowError(
                expect.objectContaining({
                    code: 'ALREADY_EXISTS',
                    reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
                })
            );
        });
    });

    it('the preview lists several problems at once, in the fixed order', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const cap = 90_000;
            await seedAgreementDefaults(tx, { userId, maxChargeMinor: cap });
            const venueVersionId = await seedPlanVersion(tx, {
                vertical: VENUE,
                current: false
            });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }],
                    amountMinor: cap + 1,
                    graceDays: 28
                }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.valid).toBe(false);
            expect(preview.problems.map((p) => p.code)).toEqual([
                'AGREEMENT_LINE_NOT_CURRENT',
                'AGREEMENT_AMOUNT_OUT_OF_RANGE',
                'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
            ]);
        });
    });

    it('AC-1.4: an OFFERED agreement lists AGREEMENT_ALREADY_OFFERED', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { agreementId } = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VerticalEnum.EXPERIENCE }],
                state: 'PENDING'
            });
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_ALREADY_OFFERED',
                vertical: null,
                params: { existingAgreementId: agreementId }
            });
        });
    });

    it('AC-1.4: an ACTIVE agreement with a live payer lists AGREEMENT_ALREADY_LIVE', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { agreementId } = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VerticalEnum.EXPERIENCE }],
                state: 'ACTIVE'
            });
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_ALREADY_LIVE',
                vertical: null,
                params: { existingAgreementId: agreementId }
            });
        });
    });

    it('AC-1.4/D34: a MANUAL offer after a CANCEL_SCHEDULED agreement lists PREVIOUS_NOT_ENDED', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { agreementId } = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VerticalEnum.EXPERIENCE }],
                state: 'CANCEL_SCHEDULED'
            });
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId }]
                }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                vertical: null,
                params: { previousAgreementId: agreementId }
            });
        });
    });

    it('D47: a NEW customer whose email already has an account lists AGREEMENT_CUSTOMER_EXISTS', async () => {
        await withServiceTestTransaction(async (tx) => {
            const existingUserId = await seedAccountWithEmail(tx, 'taken@example.test');
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: {
                    kind: 'NEW',
                    email: 'taken@example.test',
                    name: 'Taken',
                    customerAsked: true
                }
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_CUSTOMER_EXISTS',
                vertical: null,
                params: { userId: existingUserId }
            });
        });
    });

    it('the preview never writes agreement rows', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const planVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const beforeVersions = await tx.select().from(agreementVersions);
            const before = await tx.select().from(agreements);
            await previewAgreementOffer({
                tx,
                terms: terms({ lines: [{ vertical: VerticalEnum.VENUE, planVersionId }] }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(await tx.select().from(agreements)).toEqual(before);
            expect(await tx.select().from(agreementVersions)).toEqual(beforeVersions);
        });
    });
});

describe('reviewer gaps (HOS-3366)', () => {
    const codes = (result: { problems: readonly { code: string }[] }): string[] =>
        result.problems.map((p) => p.code);
    const grab = (fn: () => void): unknown => {
        try {
            fn();
            return null;
        } catch (error) {
            return error;
        }
    };

    it('a private version of another vertical is not a private line', async () => {
        await withServiceTestTransaction(async (tx) => {
            const versionId = await seedPlanVersion(tx, { vertical: 'experience' });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: null,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: versionId }]
                }),
                at: 'OFFER'
            });
            expect(result.problems.map((p) => p.code)).toEqual(['AGREEMENT_LINE_NOT_PRIVATE']);
        });
    });

    it('AC-1.9: only a live, own, inheriting, non-agreement PRINCIPAL counts as outside VIP', async () => {
        await withServiceTestTransaction(async (tx) => {
            const touristVersionId = await seedPlanVersion(tx, { vertical: 'tourist' });
            const run = async (userId: string) =>
                codes(
                    await validateAgreementTerms({
                        tx,
                        customerUserId: userId,
                        terms: terms({
                            lines: [
                                { vertical: VerticalEnum.TOURIST, planVersionId: touristVersionId }
                            ]
                        }),
                        at: 'OFFER'
                    })
                );

            const dead = await seedCoverageUser(tx);
            const { subscriptionId: deadSub } = await seedVipPrincipal(tx, {
                userId: dead.userId,
                vertical: VENUE
            });
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, deadSub));
            expect(await run(dead.userId)).toEqual([]);

            const plain = await seedCoverageUser(tx);
            const { planVersionId: pubVersion, billingOptionId } = await seedCoveragePlanVersion(
                tx,
                VENUE
            );
            await seedCoverageSubscription(tx, {
                userId: plain.userId,
                vertical: VENUE,
                planVersionId: pubVersion,
                billingOptionId,
                status: 'ACTIVE'
            });
            expect(await run(plain.userId)).toEqual([]);

            const live = await seedCoverageUser(tx);
            await seedVipPrincipal(tx, { userId: live.userId, vertical: VENUE });
            expect(await run(live.userId)).toEqual(['AGREEMENT_TOURIST_VIP_REDUNDANT']);

            const other = await seedCoverageUser(tx);
            expect(await run(other.userId)).toEqual([]);

            const child = await seedCoverageUser(tx);
            await seedAgreement({
                tx,
                userId: child.userId,
                lines: [{ vertical: VENUE, inheritsTouristVip: true }],
                state: 'ACTIVE'
            });
            expect(await run(child.userId)).toEqual([]);
        });
    });

    it('AC-1.7/D18: an inheriting line with a live tourist PRINCIPAL blocks', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const venueVersionId = await seedPlanVersion(tx, {
                vertical: VENUE,
                inheritsTouristVip: true
            });
            const { planVersionId: touristVersion, billingOptionId } =
                await seedCoveragePlanVersion(tx, 'tourist');
            await seedCoverageSubscription(tx, {
                userId,
                vertical: 'tourist',
                planVersionId: touristVersion,
                billingOptionId,
                status: 'GRACE_PERIOD'
            });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                }),
                customer: { kind: 'EXISTING', userId }
            });
            expect(preview.problems).toEqual([
                { code: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION', vertical: 'tourist' }
            ]);
            expect(preview.blocking).toHaveLength(1);
        });
    });

    it('AC-8.15: replacingVersionId drops only the children of the version being replaced', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const seeded = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING',
                paymentMethod: 'MANUAL'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const offerTerms = terms({
                paymentMethod: 'MANUAL',
                graceDays: null,
                lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
            });
            const base = { tx, customerUserId: userId, terms: offerTerms, at: 'OFFER' as const };
            expect((await validateAgreementTerms(base)).warnings).toHaveLength(1);
            expect(
                (await validateAgreementTerms({ ...base, replacingVersionId: seeded.versionId }))
                    .warnings
            ).toHaveLength(0);
        });
    });

    it('AC-1.7: a MANUAL offer keeps the CANCEL_SCHEDULED agreement child as a blocker', async () => {
        await withServiceTestTransaction(async (tx) => {
            const a = await seedCoverageUser(tx);
            const b = await seedCoverageUser(tx);
            await seedAgreement({
                tx,
                userId: a.userId,
                lines: [{ vertical: VENUE }],
                state: 'CANCEL_SCHEDULED'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const offerTerms = terms({
                paymentMethod: 'MANUAL',
                graceDays: null,
                lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
            });
            // R1: another customer's agreement is never listed.
            expect(
                codes(
                    await previewAgreementOffer({
                        tx,
                        terms: offerTerms,
                        customer: { kind: 'EXISTING', userId: b.userId }
                    })
                )
            ).toEqual([]);
            // V10: the MANUAL offer over the same vertical still sees the child.
            const result = await validateAgreementTerms({
                tx,
                customerUserId: a.userId,
                terms: offerTerms,
                at: 'OFFER'
            });
            expect(result.warnings).toHaveLength(1);
            const atAuthorize = await validateAgreementTerms({
                ...{ tx, customerUserId: a.userId, terms: offerTerms },
                at: 'AUTHORIZE',
                versionId: crypto.randomUUID()
            });
            // V13: the 409 carries details.blocking.
            expect(grab(() => assertAgreementTermsValid(atAuthorize))).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
            });
            const thrown = grab(() => assertAgreementTermsValid(atAuthorize)) as {
                details?: { blocking?: unknown };
            } | null;
            expect(thrown?.details?.blocking).toEqual(atAuthorize.blocking);
        });
    });

    it('AC-1.3/AC-1.9: a 422 wins over a 409 and the VIP refusal carries its id', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const experienceVersionId = await seedPlanVersion(tx, { vertical: 'experience' });
            const { planVersionId: pubVersion, billingOptionId } = await seedCoveragePlanVersion(
                tx,
                'experience'
            );
            await seedCoverageSubscription(tx, {
                userId,
                vertical: 'experience',
                planVersionId: pubVersion,
                billingOptionId,
                status: 'ACTIVE'
            });
            const result = await validateAgreementTerms({
                tx,
                customerUserId: userId,
                at: 'AUTHORIZE',
                versionId: crypto.randomUUID(),
                terms: terms({
                    amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR - 1,
                    lines: [
                        { vertical: VerticalEnum.EXPERIENCE, planVersionId: experienceVersionId }
                    ]
                })
            });
            expect(result.blocking).toHaveLength(1);
            expect(grab(() => assertAgreementTermsValid(result))).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            });
            const vip = grab(() =>
                assertAgreementTermsValid({
                    blocking: [],
                    problems: [
                        {
                            code: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
                            vertical: 'tourist',
                            params: { inheritingSubscriptionId: 'abc' }
                        }
                    ]
                })
            );
            expect(vip).toMatchObject({
                code: 'VALIDATION_ERROR',
                details: { inheritingSubscriptionId: 'abc' }
            });
        });
    });

    it('D47: a banned, system or deleted customer is unavailable; a missing one is 404', async () => {
        await withServiceTestTransaction(async (tx) => {
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const offerTerms = terms({
                lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
            });
            for (const patch of [
                { banned: true },
                { isSystemAccount: true },
                { deletedAt: new Date() }
            ]) {
                const { userId } = await seedCoverageUser(tx);
                await tx.update(users).set(patch).where(eq(users.id, userId));
                const preview = await previewAgreementOffer({
                    tx,
                    terms: offerTerms,
                    customer: { kind: 'EXISTING', userId }
                });
                expect([preview.valid, codes(preview)]).toEqual([
                    false,
                    ['AGREEMENT_CUSTOMER_UNAVAILABLE']
                ]);
            }
            await expect(
                previewAgreementOffer({
                    tx,
                    terms: offerTerms,
                    customer: { kind: 'EXISTING', userId: crypto.randomUUID() }
                })
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    it('AC-1.4/D14: a CARD offer over a CANCEL_SCHEDULED agreement is valid; live states list ALREADY_LIVE', async () => {
        await withServiceTestTransaction(async (tx) => {
            for (const state of ['CANCEL_SCHEDULED', 'ACTIVE', 'GRACE', 'SUSPENDED'] as const) {
                const { userId } = await seedCoverageUser(tx);
                await seedAgreement({ tx, userId, lines: [{ vertical: VENUE }], state });
                const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
                const preview = await previewAgreementOffer({
                    tx,
                    terms: terms({
                        lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                    }),
                    customer: { kind: 'EXISTING', userId }
                });
                expect(codes(preview)).toEqual(
                    state === 'CANCEL_SCHEDULED' ? [] : ['AGREEMENT_ALREADY_LIVE']
                );
            }
        });
    });

    it('AC-8.15: a CARD replacement preview skips the replaced agreement and is valid', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const offered = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                }),
                customer: { kind: 'EXISTING', userId },
                replacingVersionId: offered.versionId
            });
            expect(preview.valid).toBe(true);
            expect(preview.problems).toEqual([]);
        });
    });

    it('AC-8.15: a MANUAL replacement preview skips the replaced agreement and is valid', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const offered = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                }),
                customer: { kind: 'EXISTING', userId },
                replacingVersionId: offered.versionId
            });
            expect(preview.valid).toBe(true);
            expect(preview.problems).toEqual([]);
        });
    });

    it('AC-8.15: a replacement preview still lists another open agreement', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const offered = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING'
            });
            const active = await seedAgreement({
                tx,
                userId,
                lines: [{ vertical: VerticalEnum.EXPERIENCE }],
                state: 'ACTIVE'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                }),
                customer: { kind: 'EXISTING', userId },
                replacingVersionId: offered.versionId
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_ALREADY_LIVE',
                vertical: null,
                params: { existingAgreementId: active.agreementId }
            });
            expect(preview.problems).not.toContainEqual(
                expect.objectContaining({ code: 'AGREEMENT_ALREADY_OFFERED' })
            );
        });
    });

    it('AC-8.15: a replacingVersionId of another customer skips nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const a = await seedCoverageUser(tx);
            const b = await seedCoverageUser(tx);
            const aAgreement = await seedAgreement({
                tx,
                userId: a.userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING'
            });
            const bAgreement = await seedAgreement({
                tx,
                userId: b.userId,
                lines: [{ vertical: VENUE }],
                state: 'PENDING'
            });
            const venueVersionId = await seedPlanVersion(tx, { vertical: VENUE });
            const preview = await previewAgreementOffer({
                tx,
                terms: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: venueVersionId }]
                }),
                customer: { kind: 'EXISTING', userId: a.userId },
                replacingVersionId: bAgreement.versionId
            });
            expect(preview.problems).toContainEqual({
                code: 'AGREEMENT_ALREADY_OFFERED',
                vertical: null,
                params: { existingAgreementId: aAgreement.agreementId }
            });
        });
    });
});
