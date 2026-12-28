import {
    and,
    billingOptions,
    eq,
    getDb,
    subscriptionModel as liveCommitmentReader,
    trials
} from '@repo/db';
import {
    BillingCycleSchema,
    PlanPaymentMethodsSchema,
    ServiceErrorCode,
    type SignupNoticeResponse,
    SignupNoticeResponseSchema,
    VerticalEnumSchema
} from '@repo/schemas';
import {
    readBillingChoice,
    readOwnSubscriptions,
    readResumableCheckoutUrl,
    resolveChargesStopped,
    ServiceError
} from '@repo/service-core';
import { isTrialRunning } from '../../services/listing-notices/listing-notices.builder';
import { getClock } from '../../utils/clock';
import { readPendingPromo, readPreviewPromo } from './read-pending-promo';
import {
    touristVipCancelledOnActivation,
    touristVipCancelledOnReturn
} from './tourist-vip-inheritance';

const DAY_MS = 86_400_000;

/**
 * Read-only composition for the signup checkout notice. It resolves the
 * selected option's vertical and that user's trial in the same vertical.
 *
 * @throws `NOT_FOUND` when the billing option does not exist.
 * @throws `INTERNAL_ERROR` when the stored vertical is outside the contract.
 * @throws Any database read error so the page can show its conditional notice.
 */
export async function readSignupNotice(input: {
    readonly userId: string;
    readonly billingOptionId: string;
    /** HOS-3143: a code typed at checkout, previewed like the checkout would attach it. */
    readonly promoCode?: string;
}): Promise<SignupNoticeResponse> {
    const choice = await readBillingChoice({ billingOptionId: input.billingOptionId });
    const vertical = VerticalEnumSchema.safeParse(choice.vertical);
    if (!vertical.success) {
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Unknown billing option vertical');
    }
    const listPlan = await readPlan({ billingOptionId: input.billingOptionId });
    const now = getClock().clock.now();
    const commitment = await liveCommitmentReader.findLiveCommitment({
        userId: input.userId,
        vertical: vertical.data
    });
    const samePending =
        commitment &&
        commitment.subscription.status === 'PENDING_AUTHORIZATION' &&
        commitment.subscription.billingOptionId === input.billingOptionId
            ? commitment.subscription
            : null;
    // HOS-2382: a pending subscription on this very option already carries its
    // promo, so the confirmation shows what the provider will charge. HOS-3143:
    // otherwise (or when a code is typed) the promos the checkout WILL attach are
    // previewed with the checkout's own rules, so the summary shows the first
    // charge Mercado Pago makes instead of the list price.
    const promo =
        samePending && !input.promoCode
            ? await readPendingPromo({
                  subscription: samePending,
                  listAmountMinor: listPlan.amount
              })
            : await readPreviewPromo({
                  userId: input.userId,
                  vertical: vertical.data,
                  plan: listPlan,
                  pendingSubscriptionId: samePending?.id ?? null,
                  promoCode: input.promoCode,
                  now
              });
    const plan = promo ? { ...listPlan, promo } : listPlan;
    // Reuse the own-subscriptions read, which verifies successor.succeedsId and
    // exposes the same deadline already shown in My Subscriptions.
    const ownSubscriptions = await readOwnSubscriptions({ userId: input.userId, now });
    const successor = ownSubscriptions.find(
        (row) => row.vertical === vertical.data && row.succession?.checkoutOpen
    );
    let pendingAttempt: SignupNoticeResponse['pendingAttempt'] = null;
    if (
        commitment &&
        commitment.subscription.status === 'PENDING_AUTHORIZATION' &&
        commitment.subscription.billingOptionId &&
        commitment.subscription.billingOptionId !== input.billingOptionId &&
        commitment.subscription.authorizationWindowEndsAt &&
        commitment.subscription.authorizationWindowEndsAt > now &&
        commitment.providerLink &&
        commitment.idempotencyKey?.completedAt
    ) {
        const attemptPlan = await readPlan({
            billingOptionId: commitment.subscription.billingOptionId
        });
        const attemptPromo = await readPendingPromo({
            subscription: commitment.subscription,
            listAmountMinor: attemptPlan.amount
        });
        pendingAttempt = {
            subscriptionId: commitment.subscription.id,
            plan: attemptPromo ? { ...attemptPlan, promo: attemptPromo } : attemptPlan,
            checkoutUrl: readResumableCheckoutUrl({ commitment }),
            takenBy: 'LIVE_PRINCIPAL',
            authorizationWindowEndsAt:
                commitment.subscription.authorizationWindowEndsAt.toISOString()
        };
    }
    const blockingCommitment: SignupNoticeResponse['blockingCommitment'] = successor
        ? {
              takenBy: 'SUCCESSOR_PENDING',
              checkoutDeadline: successor.succession?.checkoutDeadline ?? null
          }
        : undefined;
    let touristVip: SignupNoticeResponse['touristVip'];
    switch (vertical.data) {
        case 'tourist':
            if (await touristVipCancelledOnReturn({ userId: input.userId })) {
                touristVip = { status: 'CANCELLED_ON_RETURN' };
            } else {
                touristVip = { status: 'NOT_AFFECTED' };
            }
            break;
        case 'accommodation':
        case 'venue':
        case 'experience':
            touristVip = (await touristVipCancelledOnActivation({
                userId: input.userId,
                planVersionId: choice.planVersionId
            })) ?? { status: 'NOT_AFFECTED' };
            break;
        case 'partner':
            touristVip = { status: 'NOT_AFFECTED' };
            break;
        default:
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Unknown billing option vertical'
            );
    }
    const [trial] = await getDb()
        .select({
            id: trials.id,
            status: trials.status,
            startedAt: trials.startedAt,
            endsAt: trials.endsAt
        })
        .from(trials)
        .where(and(eq(trials.userId, input.userId), eq(trials.vertical, vertical.data)))
        .limit(1);
    const paymentMethods = PlanPaymentMethodsSchema.parse(choice.paymentMethods);
    // A failed read counts as unconfirmed: the notice only warns, so silence is the worse error.
    const unconfirmedCharge = !(await resolveChargesStopped({
        userId: input.userId,
        vertical: vertical.data
    }));
    if (!isTrialRunning({ trial: trial ?? null, now }).running || !trial?.endsAt) {
        return {
            plan,
            pendingAttempt,
            ...(blockingCommitment ? { blockingCommitment } : {}),
            unconfirmedCharge,
            vertical: vertical.data,
            paymentMethods,
            touristVip,
            trial: { status: 'NOT_RUNNING' }
        };
    }

    return {
        plan,
        pendingAttempt,
        ...(blockingCommitment ? { blockingCommitment } : {}),
        unconfirmedCharge,
        vertical: vertical.data,
        paymentMethods,
        touristVip,
        trial: {
            status: 'RUNNING',
            endsAt: trial.endsAt.toISOString(),
            daysLeft: Math.ceil((trial.endsAt.getTime() - now.getTime()) / DAY_MS)
        }
    };
}

async function readPlan(input: {
    readonly billingOptionId: string;
}): Promise<SignupNoticeResponse['plan']> {
    const choice = await readBillingChoice({ billingOptionId: input.billingOptionId });
    const [option] = await getDb()
        .select({
            cycle: billingOptions.cycle,
            amount: billingOptions.amount,
            currency: billingOptions.currency
        })
        .from(billingOptions)
        .where(eq(billingOptions.id, input.billingOptionId))
        .limit(1);
    if (!option) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Billing option not found');
    const cycle = BillingCycleSchema.safeParse(option.cycle);
    if (!cycle.success)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Unknown billing option cycle');
    const currency = SignupNoticeResponseSchema.shape.plan.shape.currency.safeParse(
        option.currency
    );
    if (!currency.success)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Unknown billing option currency');
    return {
        slug: choice.planSlug,
        name: choice.planName,
        amount: option.amount,
        currency: currency.data,
        cycle: cycle.data
    };
}
