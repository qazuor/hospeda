import {
    billingOptions,
    type DrizzleClient,
    eq,
    planVersions,
    promoCodes,
    promoRedemptions,
    type SelectSubscription,
    subscriptions,
    users
} from '@repo/db';
import { seedCoveragePlanVersion, seedCoverageUser } from './coverage-fixtures.js';
import { nextPlanVersionRank } from './plan-version-rank.js';

type Cycle = 'monthly' | 'quarterly' | 'semiannual' | 'annual';

/** Seeds one user with a principal on its own plan, priced as asked. Everything lives in `tx`. */
export async function seedInsightsPrincipal(
    tx: DrizzleClient,
    input: {
        readonly amountMinor?: number;
        readonly cycle?: Cycle;
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly status?: string;
    } = {}
): Promise<SelectSubscription & { readonly userId: string; readonly planVersionId: string }> {
    const { userId } = await seedCoverageUser(tx);
    const { planVersionId, billingOptionId } = await seedCoveragePlanVersion(tx, 'accommodation');
    await tx
        .update(billingOptions)
        .set({ amount: input.amountMinor ?? 1_000_000, cycle: input.cycle ?? 'monthly' })
        .where(eq(billingOptions.id, billingOptionId));
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId,
            vertical: 'accommodation',
            planVersionId,
            billingOptionId,
            paymentMethod: input.paymentMethod ?? 'CARD',
            status: input.status ?? 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning();
    if (!row) throw new Error('insights principal missing');
    return { ...row, userId, planVersionId };
}

/** Seeds a live discount redemption on a subscription. */
export async function seedInsightsPromo(
    tx: DrizzleClient,
    input: {
        readonly subscription: { readonly id: string; readonly userId: string };
        readonly discountKind: 'PERCENTAGE' | 'FIXED';
        readonly value: number;
        /** `null` lasts forever. */
        readonly remainingCharges: number | null;
        readonly redeemedAt?: Date;
    }
): Promise<void> {
    const [code] = await tx
        .insert(promoCodes)
        .values({
            code: `INS-${crypto.randomUUID()}`,
            discountKind: input.discountKind,
            value: input.value,
            allVerticals: true,
            validFrom: new Date('2026-01-01T00:00:00.000Z'),
            stackable: true,
            usableWithAnotherActive: true,
            durationKind: input.remainingCharges === null ? 'FOREVER' : 'N_CHARGES',
            durationCharges: input.remainingCharges === null ? null : 3
        })
        .returning({ id: promoCodes.id });
    if (!code) throw new Error('insights promo missing');
    await tx.insert(promoRedemptions).values({
        promoCodeId: code.id,
        userId: input.subscription.userId,
        subscriptionId: input.subscription.id,
        redeemedAt: input.redeemedAt ?? new Date('2026-08-01T00:00:00.000Z'),
        initialCharges: input.remainingCharges,
        remainingCharges: input.remainingCharges
    });
}

/** Seeds another version of a plan with one option, as a change or migration destination. */
export async function seedInsightsDestination(
    tx: DrizzleClient,
    input: {
        readonly planVersionId: string;
        readonly amountMinor: number;
        readonly cycle?: Cycle;
    }
): Promise<{ readonly planVersionId: string; readonly billingOptionId: string }> {
    const [source] = await tx
        .select({ planId: planVersions.planId, vertical: planVersions.vertical })
        .from(planVersions)
        .where(eq(planVersions.id, input.planVersionId));
    if (!source) throw new Error('insights source version missing');
    const [version] = await tx
        .insert(planVersions)
        .values({
            ...source,
            rank: nextPlanVersionRank(),
            sellable: false,
            current: false,
            trialDays: 0,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('insights destination version missing');
    const [option] = await tx
        .insert(billingOptions)
        .values({
            planVersionId: version.id,
            cycle: input.cycle ?? 'monthly',
            amount: input.amountMinor,
            currency: 'ARS'
        })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('insights destination option missing');
    return { planVersionId: version.id, billingOptionId: option.id };
}

/** Seeds `count` more users with a principal on the same plan as `like`. */
export async function seedInsightsPrincipals(
    tx: DrizzleClient,
    input: { readonly like: SelectSubscription; readonly count: number }
): Promise<readonly SelectSubscription[]> {
    const owners = await tx
        .insert(users)
        .values(
            Array.from({ length: input.count }, () => ({
                email: `insights-${crypto.randomUUID()}@example.test`,
                displayName: 'Insights test user',
                emailVerified: true,
                lifecycleState: 'ACTIVE' as const
            }))
        )
        .returning({ id: users.id });
    const { vertical, planVersionId, billingOptionId } = input.like;
    return tx
        .insert(subscriptions)
        .values(
            owners.map((owner) => ({
                userId: owner.id,
                vertical,
                planVersionId,
                billingOptionId,
                paymentMethod: 'CARD',
                status: 'ACTIVE',
                class: 'PRINCIPAL'
            }))
        )
        .returning();
}
