import type { PendingSource } from '../pending-source';
import { createAgreementInstallmentDueSource } from './agreement-installment-due.source';
import {
    createBenefitUsagesToConfirmSource,
    type PendingBenefitUsagesPort
} from './benefit-usages-to-confirm.source';
import { createDraftMissingPublishDataSource } from './draft-missing-publish-data.source';
import {
    createGuestUnreadMessagesSource,
    type GuestUnreadPort
} from './guest-unread-messages.source';
import {
    createOwnerUnreadMessagesSource,
    type OwnerUnreadPort
} from './owner-unread-messages.source';
import { createPlanPaymentOverdueSource } from './plan-payment-overdue.source';
import { createReferralUpdatesSource } from './referral-updates.source';
import {
    type CanRespondToReviews,
    createReviewsToAnswerSource,
    type ReviewAnswerVertical,
    type UnansweredReviewsPort
} from './reviews-to-answer.source';

/** Everything the registered sources read from. Supplied by the API composition root. */
export interface PendingSourceDeps {
    readonly conversations: GuestUnreadPort & OwnerUnreadPort;
    readonly benefitUsages: PendingBenefitUsagesPort;
    readonly reviews: Readonly<Record<ReviewAnswerVertical, UnansweredReviewsPort>>;
    readonly canRespondToReviews: CanRespondToReviews;
    readonly countOverduePlans: Parameters<
        typeof createPlanPaymentOverdueSource
    >[0]['countOverduePlans'];
    readonly findIncompleteDrafts: Parameters<
        typeof createDraftMissingPublishDataSource
    >[0]['findIncompleteDrafts'];
    readonly countReferralUpdates: Parameters<
        typeof createReferralUpdatesSource
    >[0]['countReferralUpdates'];
}

/**
 * Builds the ordered registry of pending sources. The order is the tiebreak for
 * items of equal severity. Adding a source is one new file plus one line here.
 *
 * @param deps - The ports the sources read through.
 */
export function createPendingSources(deps: PendingSourceDeps): readonly PendingSource[] {
    return [
        createOwnerUnreadMessagesSource({ conversations: deps.conversations }),
        createBenefitUsagesToConfirmSource({ usages: deps.benefitUsages }),
        createGuestUnreadMessagesSource({ conversations: deps.conversations }),
        createReviewsToAnswerSource({
            reviews: deps.reviews,
            canRespondToReviews: deps.canRespondToReviews
        }),
        createPlanPaymentOverdueSource(deps),
        createDraftMissingPublishDataSource(deps),
        createReferralUpdatesSource(deps),
        createAgreementInstallmentDueSource()
    ] as const;
}
