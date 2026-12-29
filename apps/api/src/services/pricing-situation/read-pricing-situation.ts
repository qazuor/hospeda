import { and, eq, getDb, planCatalogModel, subscriptionModel, trials } from '@repo/db';
import {
    type PricingSituationResponse,
    type PricingSituationVertical,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    findLiveAgreementChildTerms,
    readLivePermanentGrantPlan,
    ServiceError
} from '@repo/service-core';
import type { PublicationVertical } from '../../../../../packages/verticals/src/publication/publication-types';
import { touristVipInheritance } from '../../routes/billing-subscription/tourist-vip-inheritance';
import { getClock } from '../../utils/clock';
import { isTrialRunning } from '../listing-notices/listing-notices.builder';
import { resolveSubscribeDestinationForUser } from '../listing-publication/subscribe-destination.service';

type Vertical = PricingSituationVertical;

/**
 * Live subscription statuses that are in force and paid for (HOS-2665). Only these win
 * over a live permanent grant; `PENDING_AUTHORIZATION`, `PAUSED` and `SUSPENDED` do not.
 */
const PAID_IN_FORCE: ReadonlySet<string> = new Set(['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED']);

/**
 * Resolve the same pricing gates and in the same order as S1 and PB1.
 *
 * Order: inherited tourist VIP (tourist only), then a live agreement child
 * (HOS-3443: `AGREEMENT`), then a live subscription (the person is paying, so a
 * paid subscription in force wins over a grant; any other live status yields to
 * it), then a live permanent grant (HOS-2665: `GRANTED`, which replaces the
 * grant's `COVERED`/`TRIAL` for the host verticals and the tourist `CHECKOUT`),
 * then the vertical's own question.
 */
export async function readPricingSituation(input: {
    readonly userId: string;
    readonly vertical: Vertical;
}): Promise<PricingSituationResponse> {
    const verticalQuestions: Record<Vertical, () => Promise<PricingSituationResponse>> = {
        accommodation: () =>
            readPublicationSituation({ ...input, vertical: VerticalEnum.ACCOMMODATION }),
        venue: () => readPublicationSituation({ ...input, vertical: VerticalEnum.VENUE }),
        experience: () => readPublicationSituation({ ...input, vertical: VerticalEnum.EXPERIENCE }),
        tourist: () => readTouristSituation()
    };

    if (
        input.vertical === 'tourist' &&
        (await touristVipInheritance.inherits({ userId: input.userId }))
    ) {
        return { situation: 'TOURIST_VIP_INHERITED' };
    }

    // HOS-3443: a live agreement child wins right after inherited VIP and before any
    // ordinary subscription, permanent grant or the vertical's own question. The
    // `SUBSCRIBED` branch below would throw on a child, which has no billing option.
    const agreement = await findLiveAgreementChildTerms(input);
    if (agreement) {
        return {
            situation: 'AGREEMENT',
            agreementId: agreement.agreementId,
            agreementState:
                agreement.status === 'PENDING_AUTHORIZATION' ? 'PENDING_AUTHORIZATION' : 'INCLUDED',
            paymentMethod: agreement.paymentMethod
        };
    }

    const [commitment, { plan: granted }] = await Promise.all([
        subscriptionModel.findLiveCommitment(input),
        readLivePermanentGrantPlan(input)
    ]);
    // A live subscription wins over a grant only while it is in force and paid for: an
    // abandoned checkout, a suspension or a pause must not hide the plan the grant holds.
    if (commitment && (!granted || PAID_IN_FORCE.has(commitment.subscription.status))) {
        const row = commitment.subscription;
        if (!row.planVersionId || !row.billingOptionId) {
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Live commitment is missing billing references'
            );
        }
        return {
            situation: 'SUBSCRIBED',
            status: row.status as Extract<
                PricingSituationResponse,
                { situation: 'SUBSCRIBED' }
            >['status'],
            planVersionId: row.planVersionId,
            billingOptionId: row.billingOptionId
        };
    }

    if (granted) {
        return {
            situation: 'GRANTED',
            planId: granted.planId,
            planVersionId: granted.planVersionId,
            planName: granted.planName,
            since: granted.since.toISOString()
        };
    }

    return verticalQuestions[input.vertical]();
}

async function readTouristSituation(): Promise<PricingSituationResponse> {
    const plans = await planCatalogModel.findSellableCurrentVersions({ vertical: 'tourist' });
    return plans.length ? { situation: 'CHECKOUT' } : { situation: 'NO_PLANS' };
}

async function readPublicationSituation(input: {
    readonly userId: string;
    readonly vertical: PublicationVertical;
}): Promise<PricingSituationResponse> {
    const result = await resolveSubscribeDestinationForUser(input);
    const destinationMap: Record<
        typeof result.destination,
        () => Promise<PricingSituationResponse>
    > = {
        PUBLISH: async () => {
            if (result.destination !== 'PUBLISH') {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Publication destination changed'
                );
            }
            return { situation: 'FIRST_USE', trialDays: result.trialDays };
        },
        NO_PLANS_AVAILABLE: async () => ({ situation: 'NO_PLANS' }),
        CHECKOUT: async () => ({ situation: 'CHECKOUT' }),
        COVERED: async () => {
            const [trial] = await getDb()
                .select({
                    status: trials.status,
                    startedAt: trials.startedAt,
                    endsAt: trials.endsAt
                })
                .from(trials)
                .where(and(eq(trials.userId, input.userId), eq(trials.vertical, input.vertical)))
                .limit(1);
            const running = isTrialRunning({
                trial: trial ?? null,
                now: getClock().clock.now()
            }).running;
            return running ? { situation: 'TRIAL' } : { situation: 'COVERED' };
        }
    };
    return destinationMap[result.destination]();
}
