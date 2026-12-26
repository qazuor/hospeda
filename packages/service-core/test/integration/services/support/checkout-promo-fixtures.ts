import type { Clock } from '@repo/billing-verticals-contract';
import {
    billingDeadlineVersions,
    eq,
    payments,
    promoCodes,
    promoRedemptions,
    providerLinks,
    referralPrograms,
    referralRefereeRedemptions,
    referrals,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { creditPayment } from '../../../../src/services/billing/payment/credit-payment.service.js';
import { createPromoChargePolicy } from '../../../../src/services/billing/promo/promo-charge-policy.js';
import { createPromoExhaustion } from '../../../../src/services/billing/promo/promo-exhaustion.service.js';
import { activateSubscription } from '../../../../src/services/billing/subscription/activate-subscription.service.js';
import { startSubscription } from '../../../../src/services/billing/subscription/start-subscription.service.js';
import { getServiceTestDb, getServiceTestPool } from '../helpers.js';
import { billingDeadlineValues } from './payment-fixtures.js';
import { nextPlanVersionRank } from './plan-version-rank.js';
import { noTouristVip } from './tourist-vip.js';

/** The list amount of every option the fixture creates (ARS 2.500). */
export const LIST_AMOUNT = 250_000;

function adjustableClock() {
    const start = new Date('2026-12-20T03:00:00.000Z').getTime();
    let offset = 0;
    return {
        now: () => new Date(start + offset),
        advance: ({ ms }: { readonly ms: number }) => {
            offset += ms;
        }
    } satisfies Clock & { advance(input: { readonly ms: number }): void };
}

/**
 * HOS-3104: a user with a monthly and an annual option of one accommodation
 * plan, and a payments fake with every lie ON except M1 (the creation must
 * land for a checkout to exist at all). Nothing is started.
 */
export async function checkoutFixture() {
    const clock = adjustableClock();
    const db = getServiceTestDb();
    await db
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: billingDeadlineValues })
        .onConflictDoNothing();
    const [user] = await db
        .insert(users)
        .values({
            email: `checkout-${crypto.randomUUID()}@example.test`,
            displayName: 'Checkout test',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('checkout fixture user missing');
    const pool = getServiceTestPool();
    const planId = (
        await pool.query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name, family) VALUES ($1, $2, $3, $4) RETURNING id',
            ['accommodation', `checkout-${crypto.randomUUID()}`, 'Checkout plan', 'SINGLE']
        )
    ).rows[0]?.id;
    const versionId = (
        await pool.query<{ id: string }>(
            "INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause, inherits_tourist_vip) VALUES ($1, 'accommodation', $2, true, true, 0, false, false) RETURNING id",
            [planId, nextPlanVersionRank()]
        )
    ).rows[0]?.id;
    const option = async (cycle: 'monthly' | 'annual'): Promise<string> => {
        const id = (
            await pool.query<{ id: string }>(
                "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, $2, $3, 'ARS') RETURNING id",
                [versionId, cycle, LIST_AMOUNT]
            )
        ).rows[0]?.id;
        if (!id) throw new Error('checkout fixture option missing');
        return id;
    };
    const monthlyOptionId = await option('monthly');
    const annualOptionId = await option('annual');
    const provider = new FakePaymentProvider({
        clock,
        idNamespace: crypto.randomUUID(),
        honestAbout: [{ lie: 'M1', why: 'a checkout needs its authorization creation to land' }],
        withoutBehaviour: [{ behaviour: 'RP12', why: 'fixture covers subscription billing' }]
    });
    const ports = {
        provider,
        clock,
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
        touristVipInheritance: noTouristVip,
        planPolicy: async () => ({
            graceDays: 10,
            allowsPause: false,
            current: true,
            sellable: true
        })
    };
    return { clock, provider, ports, user, monthlyOptionId, annualOptionId };
}

export type CheckoutFixture = Awaited<ReturnType<typeof checkoutFixture>>;

/** A monthly ARS option of a fresh plan in another vertical, for cross-vertical cases. */
export async function monthlyOptionIn(vertical: 'venue' | 'experience'): Promise<string> {
    const pool = getServiceTestPool();
    const planId = (
        await pool.query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name) VALUES ($1, $2, $3) RETURNING id',
            [vertical, `checkout-${crypto.randomUUID()}`, 'Checkout plan']
        )
    ).rows[0]?.id;
    const versionId = (
        await pool.query<{ id: string }>(
            'INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause, inherits_tourist_vip) VALUES ($1, $2, $3, true, true, 0, false, false) RETURNING id',
            [planId, vertical, nextPlanVersionRank()]
        )
    ).rows[0]?.id;
    const id = (
        await pool.query<{ id: string }>(
            "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', $2, 'ARS') RETURNING id",
            [versionId, LIST_AMOUNT]
        )
    ).rows[0]?.id;
    if (!id) throw new Error('cross-vertical option missing');
    return id;
}

/** Runs S1 for the fixture's user. */
export async function checkout(
    fixture: CheckoutFixture,
    input: {
        readonly billingOptionId: string;
        readonly promoCode?: string;
        readonly payerEmail?: string;
    }
) {
    return startSubscription(
        {
            userId: fixture.user.id,
            billingOptionId: input.billingOptionId,
            returnUrl: 'https://example.test/return',
            payerEmail: input.payerEmail,
            promoCode: input.promoCode
        },
        fixture.ports
    );
}

/** The amount the fake holds on an authorization. */
export async function authorizedAmount(
    fixture: CheckoutFixture,
    authorizationId: string
): Promise<number> {
    return (await fixture.provider.readAuthorization({ authorizationId })).snapshot.amount
        .amountMinor;
}

/** Makes the fixture's user the referee of a fresh referrer. */
export async function makeReferee(fixture: CheckoutFixture): Promise<string> {
    const db = getServiceTestDb();
    const [referrer] = await db
        .insert(users)
        .values({
            email: `referrer-${crypto.randomUUID()}@example.test`,
            displayName: 'Referrer',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    const [referral] = await db
        .insert(referrals)
        .values({
            referrerUserId: referrer!.id,
            refereeUserId: fixture.user.id,
            code: crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
            status: 'SIGNED_UP'
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('referral missing');
    return referral.id;
}

/**
 * Creates a `REFERRAL_REFEREE` code (50% on the first charge, exclusive) and
 * points the enabled program at it.
 */
export async function pointProgramAtRefereeCode(
    input: {
        readonly value?: number;
        readonly enabled?: boolean;
        /** Restricts the code to these verticals (default: all verticals). */
        readonly verticals?: readonly string[];
    } = {}
) {
    const db = getServiceTestDb();
    const [code] = await db
        .insert(promoCodes)
        .values({
            code: `REF-${crypto.randomUUID()}`,
            effectKind: 'DISCOUNT',
            discountKind: 'PERCENTAGE',
            value: input.value ?? 50,
            durationKind: 'FIRST_CHARGE',
            durationCharges: null,
            allVerticals: input.verticals === undefined,
            verticals: input.verticals ? [...input.verticals] : null,
            totalQuota: null,
            validFrom: new Date('2026-01-01T00:00:00.000Z'),
            validUntil: null,
            stackable: false,
            usableWithAnotherActive: false,
            systemPurpose: 'REFERRAL_REFEREE'
        })
        .returning();
    if (!code) throw new Error('referee code missing');
    const values = {
        rewardMonths: 1,
        holdDays: 30,
        annualCapMonths: 6,
        cookieDays: 30,
        enabled: input.enabled ?? true,
        refereePromoCodeId: code.id
    };
    await db
        .insert(referralPrograms)
        .values({ id: 1, ...values })
        .onConflictDoUpdate({ target: referralPrograms.id, set: values });
    return code;
}

/** Creates a typed (people-facing) discount code. */
export async function typedCode(input: {
    readonly discountKind: 'PERCENTAGE' | 'FIXED';
    readonly value: number;
    readonly stackable?: boolean;
    readonly usableWithAnotherActive?: boolean;
    readonly systemPurpose?: 'REFERRAL_REFEREE';
    readonly totalQuota?: number | null;
    /** Charges the discount lasts (`N_CHARGES`); the first charge only when absent. */
    readonly durationCharges?: number;
}) {
    const [code] = await getServiceTestDb()
        .insert(promoCodes)
        .values({
            code: `TYPED-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            effectKind: 'DISCOUNT',
            discountKind: input.discountKind,
            value: input.value,
            durationKind: input.durationCharges === undefined ? 'FIRST_CHARGE' : 'N_CHARGES',
            durationCharges: input.durationCharges ?? null,
            allVerticals: true,
            verticals: null,
            totalQuota: input.totalQuota ?? null,
            validFrom: new Date('2026-01-01T00:00:00.000Z'),
            validUntil: null,
            stackable: input.stackable ?? true,
            usableWithAnotherActive: input.usableWithAnotherActive ?? true,
            systemPurpose: input.systemPurpose ?? null
        })
        .returning();
    if (!code) throw new Error('typed code missing');
    return code;
}

/** Redemptions of the user, with the subscription each sits on. */
export async function redemptionsOf(userId: string) {
    return getServiceTestDb()
        .select({
            id: promoRedemptions.id,
            promoCodeId: promoRedemptions.promoCodeId,
            subscriptionId: promoRedemptions.subscriptionId,
            remainingCharges: promoRedemptions.remainingCharges
        })
        .from(promoRedemptions)
        .where(eq(promoRedemptions.userId, userId));
}

/** The once-per-user referee rows of the user. */
export async function refereeRowsOf(userId: string) {
    return getServiceTestDb()
        .select()
        .from(referralRefereeRedemptions)
        .where(eq(referralRefereeRedemptions.userId, userId));
}

/** The status of a subscription. */
export async function statusOf(subscriptionId: string): Promise<string | undefined> {
    const [row] = await getServiceTestDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId));
    return row?.status;
}

/**
 * P1: credits a first charge of `amount` on the subscription, with the real
 * promo policy and the real S30 against the fake.
 */
export async function creditFirstCharge(
    fixture: CheckoutFixture,
    input: { readonly subscriptionId: string; readonly amount: number }
): Promise<void> {
    const db = getServiceTestDb();
    const [link] = await db
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, input.subscriptionId));
    if (!link) throw new Error('provider link missing');
    const chargeCreatedAt = fixture.clock.now();
    const [payment] = await db
        .insert(payments)
        .values({
            subscriptionId: input.subscriptionId,
            amount: input.amount,
            currency: 'ARS',
            status: 'PENDING',
            provider: link.provider,
            providerFactId: `checkout-${crypto.randomUUID()}`,
            factAt: chargeCreatedAt
        })
        .returning({ id: payments.id });
    await creditPayment(
        { paymentId: payment!.id, chargeCreatedAt },
        {
            clock: fixture.clock,
            promoCharges: createPromoChargePolicy(),
            promoExhaustion: createPromoExhaustion({
                provider: fixture.provider,
                clock: fixture.clock
            })
        }
    );
}

/** S2: the provider approves and Hospeda activates. */
export async function approveAndActivate(
    fixture: CheckoutFixture,
    input: { readonly subscriptionId: string; readonly authorizationId: string }
): Promise<void> {
    await fixture.provider.approve({ authorizationId: input.authorizationId });
    await activateSubscription(input.subscriptionId, {
        provider: fixture.provider,
        clock: fixture.clock,
        beforeCancelNotice: { beforeCancel: async () => 'SENT' },
        touristVipInheritance: noTouristVip
    });
}
