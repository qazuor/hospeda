/**
 * Composition of the email outbox renderer registry (HOS-2519 D7).
 *
 * Holds the one place that decides which renderer serves each outbox template
 * key. The production sender (`cron/jobs/email-outbox-sender.job.ts`) wraps it
 * with `createOutboxMailRenderer`; the admin email preview builds it with fake,
 * non-writing readers so a preview never touches the database. It lives under
 * `services/` so the preview does not import a cron module.
 *
 * @module services/email-outbox/outbox-renderer-registry
 */

import { getDb, referralProgramModel } from '@repo/db';
import type {
    ListingNamesReader,
    OutboxMailRenderer,
    PartnerClaimSecretIssuer,
    PendingUnitChoiceReader,
    ReceiptAccessTokenIssuer,
    ReconciliationSubjectsReader,
    ReferralProgramReader,
    UnitNoticeNamesReader
} from '@repo/notifications';
import {
    createAccountAccessRenderers,
    createAccountClaimRenderers,
    createAiChatQuotaThresholdRenderers,
    createBillingCourtesyRenderers,
    createBillingGraceReminderRenderers,
    createBillingLatePaymentRefundRenderers,
    createBillingManualInstallmentOpenedRenderers,
    createBillingManualPaymentRenderers,
    createBillingOneTimeAddonActivatedRenderers,
    createBillingPlanMigrationRenderers,
    createBillingPromoRenderers,
    createBillingProviderWatchRenderers,
    createBillingReconciliationRenderers,
    createBillingRedundantAddonsRenderers,
    createBillingRenewalRenderers,
    createBillingSignupRenderers,
    createBillingTrialLapsedPacksRenderers,
    createListingArchivedRenderers,
    createListingRetentionRenderers,
    createPartnerApplicationRenderers,
    createReferralProgressRenderers,
    createReferralRewardEarnedRenderers,
    createTrialCampaignRenderers,
    createUnitDowngradeRenderers,
    createVenueEventRenderers,
    createVenueGuestListRenderers,
    createVerticalListingRenderers,
    OUTBOX_MAIL_RENDERERS
} from '@repo/notifications';
import { issueReceiptAccessToken } from '@repo/service-core';
import { resolveAccountAccessMailCopy } from '../../utils/account-access-mail-copy.js';
import { resolveAccountClaimMailCopy } from '../../utils/account-claim-mail-copy.js';
import { resolveLatePaymentRefundMailCopy } from '../../utils/billing-late-payment-refund-mail-copy.js';
import { resolveManualInstallmentMailCopy } from '../../utils/billing-manual-installment-mail-copy.js';
import { resolveOneTimeAddonActivatedMailCopy } from '../../utils/billing-one-time-addon-activated-mail-copy.js';
import { resolveRedundantAddonsMailCopy } from '../../utils/billing-redundant-addons-mail-copy.js';
import { resolveTrialLapsedPacksMailCopy } from '../../utils/billing-trial-lapsed-packs-mail-copy.js';
import { readListingNames } from '../../utils/listing-publication/listing-names-reader.js';
import {
    readPendingUnitChoiceForMail,
    readUnitNoticeNames
} from '../../utils/listing-publication/unit-notice-readers.js';
import { apiLogger } from '../../utils/logger.js';
import { issuePartnerClaimSecret } from '../../utils/partner-application/partner-claim-secret.js';
import { resolvePartnerMailCopy } from '../../utils/partner-application/partner-mail-copy.js';
import { resolveReconciliationReasonLabel } from '../../utils/reconciliation-summary/reconciliation-reason-label.js';
import { readReconciliationSubjects } from '../../utils/reconciliation-summary/reconciliation-subjects-reader.js';
import { resolveReferralProgressMailCopy } from '../../utils/referral-progress-mail-copy.js';
import { resolveReferralRewardEarnedMailCopy } from '../../utils/referral-reward-earned-mail-copy.js';
import { resolveVenueEventMailCopy } from '../../utils/venue-event-mail-copy.js';
import { resolveVenueGuestListMailCopy } from '../../utils/venue-guest-list/mail-copy.js';
import { claimTokenOf } from '../account-claim/account-claim-token.js';

/** Input of {@link buildOutboxRendererRegistry}. */
export interface BuildOutboxRendererRegistryInput {
    /** Site base URL used in the mails' links. */
    readonly siteUrl: string;
    /** Derives the token of a claim link; defaults to the one signed with the server secret. */
    readonly claimTokenOf?: typeof claimTokenOf;
    /** Resolves listing names; defaults to the database reader. */
    readonly readListingNames?: ListingNamesReader;
    /** Resolves the reconciliation summary's subjects; defaults to the database reader. */
    readonly readReconciliationSubjects?: ReconciliationSubjectsReader;
    /**
     * API origin that serves the venue notices' one-click unsubscribe route (HOS-2267).
     * Absent: the site URL is used, which only works where the web app proxies `/api`.
     */
    readonly apiUrl?: string;
    /** Admin panel base URL for the summary's links. Absent: no links. */
    readonly adminUrl?: string;
    /** Non-production marker (e.g. `STAGING`) for the summary header. Absent in production. */
    readonly environmentLabel?: string;
    /** Issues and persists a claim secret; tests and the preview inject a fake to avoid database writes. */
    readonly issuePartnerClaimSecret?: PartnerClaimSecretIssuer;
    /** Mints the «Ver recibo» token per send attempt (HOS-2765); the preview omits it. */
    readonly issueReceiptAccessToken?: ReceiptAccessTokenIssuer;
    /** Reads the referral program for the receipt's invitation (HOS-3101); the preview injects a fake. */
    readonly readReferralProgram?: ReferralProgramReader;
    /** Names the units of a unit notice (HOS-55); defaults to the database reader. */
    readonly readUnitNames?: UnitNoticeNamesReader;
    /** Checks that the units of a queued change are still to be chosen; defaults to the database reader. */
    readonly readPendingUnitChoice?: PendingUnitChoiceReader;
}

/**
 * Production reader of the referral program: its reward months while enabled, `null`
 * when it is disabled or was never seeded (the receipt then carries no invitation).
 */
const readReferralProgramFromDb: ReferralProgramReader = async () => {
    const { program } = await referralProgramModel.getProgram();
    return program?.enabled ? { rewardMonths: program.rewardMonths } : null;
};

/**
 * Builds the outbox renderer registry: shared, trial, renewal, grace, promo,
 * plan migration, courtesy, provider watch, reconciliation, manual payment and
 * installment, late refund, one-time add-on, signup, vertical listing,
 * units stored or kept by a plan change and the reminder to choose them,
 * on-archive, pre-archive/pre-deletion retention, partner application and
 * referral reward and progress, venue guest-list and venue-event (reminder, digest, change) notices, keyed by outbox template identifier.
 *
 * Every database-backed collaborator is an optional input that defaults to the
 * production reader or writer; pass fakes to render without I/O.
 *
 * @param input - Registry configuration.
 * @returns Renderers by outbox template identifier.
 *
 * @example
 * ```ts
 * const registry = buildOutboxRendererRegistry({ siteUrl: env.HOSPEDA_SITE_URL });
 * const keys = Object.keys(registry);
 * ```
 */
export function buildOutboxRendererRegistry(
    input: BuildOutboxRendererRegistryInput
): Record<string, OutboxMailRenderer> {
    return {
        ...OUTBOX_MAIL_RENDERERS,
        ...createTrialCampaignRenderers({ siteUrl: input.siteUrl }),
        ...createAiChatQuotaThresholdRenderers({ siteUrl: input.siteUrl }),
        ...createBillingRenewalRenderers({ siteUrl: input.siteUrl }),
        ...createBillingGraceReminderRenderers({ siteUrl: input.siteUrl }),
        ...createBillingPromoRenderers({ siteUrl: input.siteUrl }),
        ...createBillingPlanMigrationRenderers({ siteUrl: input.siteUrl }),
        ...createBillingCourtesyRenderers(),
        ...createBillingProviderWatchRenderers({
            ...(input.adminUrl ? { adminUrl: input.adminUrl } : {})
        }),
        ...createBillingReconciliationRenderers({
            siteUrl: input.siteUrl,
            readSubjects: input.readReconciliationSubjects ?? readReconciliationSubjects,
            resolveReasonLabel: resolveReconciliationReasonLabel,
            ...(input.adminUrl ? { adminUrl: input.adminUrl } : {}),
            ...(input.environmentLabel ? { environmentLabel: input.environmentLabel } : {}),
            onEnrichmentError: ({ error }) =>
                apiLogger.warn(
                    { error: error instanceof Error ? error.message : String(error) },
                    'Reconciliation notice: subjects could not be resolved; sending without them'
                )
        }),
        ...createBillingManualPaymentRenderers({
            readSubjects: input.readReconciliationSubjects ?? readReconciliationSubjects,
            ...(input.adminUrl ? { adminUrl: input.adminUrl } : {}),
            onEnrichmentError: ({ error }) =>
                apiLogger.warn(
                    { error: error instanceof Error ? error.message : String(error) },
                    'Manual installment notice: subject could not be resolved; sending without it'
                )
        }),
        ...createBillingManualInstallmentOpenedRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveManualInstallmentMailCopy
        }),
        ...createBillingLatePaymentRefundRenderers({
            resolveCopy: resolveLatePaymentRefundMailCopy
        }),
        ...createBillingOneTimeAddonActivatedRenderers({
            siteUrl: input.siteUrl,
            readListingNames: input.readListingNames ?? readListingNames,
            resolveCopy: resolveOneTimeAddonActivatedMailCopy
        }),
        ...createBillingTrialLapsedPacksRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveTrialLapsedPacksMailCopy
        }),
        ...createAccountAccessRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveAccountAccessMailCopy
        }),
        ...createAccountClaimRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveAccountClaimMailCopy,
            claimTokenOf: input.claimTokenOf ?? claimTokenOf
        }),
        ...createBillingRedundantAddonsRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveRedundantAddonsMailCopy
        }),
        ...createBillingSignupRenderers({
            siteUrl: input.siteUrl,
            issueReceiptAccessToken:
                input.issueReceiptAccessToken ??
                (({ receiptId, userId }) =>
                    issueReceiptAccessToken({
                        tx: getDb(),
                        receiptId,
                        userId,
                        now: new Date()
                    })),
            readReferralProgram: input.readReferralProgram ?? readReferralProgramFromDb
        }),
        ...createVerticalListingRenderers({
            siteUrl: input.siteUrl,
            readListingNames: input.readListingNames ?? readListingNames
        }),
        ...createUnitDowngradeRenderers({
            siteUrl: input.siteUrl,
            readUnitNames: input.readUnitNames ?? readUnitNoticeNames,
            readPendingUnitChoice: input.readPendingUnitChoice ?? readPendingUnitChoiceForMail
        }),
        ...createListingArchivedRenderers({ siteUrl: input.siteUrl }),
        ...createListingRetentionRenderers({ siteUrl: input.siteUrl }),
        ...createPartnerApplicationRenderers({
            siteUrl: input.siteUrl,
            issueClaimSecret: input.issuePartnerClaimSecret ?? issuePartnerClaimSecret,
            resolveCopy: resolvePartnerMailCopy
        }),
        ...createReferralRewardEarnedRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveReferralRewardEarnedMailCopy
        }),
        ...createReferralProgressRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveReferralProgressMailCopy
        }),
        ...createVenueGuestListRenderers({
            siteUrl: input.siteUrl,
            resolveCopy: resolveVenueGuestListMailCopy
        }),
        ...createVenueEventRenderers({
            siteUrl: input.siteUrl,
            ...(input.apiUrl ? { apiUrl: input.apiUrl } : {}),
            resolveCopy: resolveVenueEventMailCopy
        })
    };
}
