/**
 * Cron Job Registry
 * Central registry for all scheduled jobs in the system
 * @module cron/registry
 */

import {
    accommodationVideoCleanupJob,
    accountWriteAuditRetentionJob,
    adminMutationAuditRetentionJob,
    aiListingQuestionsRetentionJob,
    aiQuestionsWeeklyDigestJob,
    alertsDigestJob,
    appLogPurgeJob,
    archiveExpiredPromotionsJob,
    billingAgreementConsistencyCheckJob,
    billingCreationsSweepJob,
    billingDeferredCancellationRetryJob,
    billingPromoEndingNoticeJob,
    billingReconciliationSummaryJob,
    billingReconciliationSweepJob,
    calendarSyncGoogleJob,
    calendarSyncIcalJob,
    cloudinaryE2eCleanupJob,
    cloudinaryUsageWatchJob,
    commercialProposalRetentionJob,
    conversationNotificationJob,
    conversationTokenCleanupJob,
    conversationTokenReminderJob,
    cronRunPurgeJob,
    dbTimeoutsProbeBudgetJob,
    dbTimeoutsProbeIdleJob,
    destinationWeatherFetchJob,
    directEmailGroupSenderJob,
    emailOutboxSenderJob,
    entityViewsPurgeJob,
    exchangeRateFetchJob,
    experienceReservationExpiryJob,
    experienceReservationRetentionJob,
    hostTradeStatsReconcileJob,
    hostTradeUsageExpiryJob,
    hostTradeUsageReminderJob,
    integrationEventRetentionJob,
    integrationRelayJob,
    leadIntakeBackstopJob,
    listingCoverageReconcilerJob,
    listingInactivityArchiveJob,
    listingRemoteDeletionRetryJob,
    listingRetentionPassJob,
    listingVideoCleanupJob,
    mailDeliveryEventRetentionJob,
    manualGraceExpiryJob,
    manualInstallmentOpenJob,
    mcpAuditRetentionJob,
    mediaOrphanCleanupJob,
    newsletterCloseCampaignsJob,
    newsletterScheduleTickJob,
    newsletterSignupReconciliationJob,
    notificationLogPurgeJob,
    notificationScheduleJob,
    pageRevalidationJob,
    paymentWindowExpiryJob,
    planMigrationApplicationJob,
    planMigrationNoticeJob,
    pollApifyReputationRunsJob,
    providerNotificationRetentionJob,
    providerWatchBatteryJob,
    publicStatsSnapshotJob,
    referralQualificationSweepJob,
    refreshExternalReputationJob,
    searchIndexRefreshJob,
    sessionRecordingRetentionJob,
    subscriptionGraceReminderJob,
    subscriptionPauseEndJob,
    subscriptionRenewalNoticeJob,
    subscriptionScheduledChangeJob,
    subscriptionServiceEndJob,
    subscriptionSuccessionReevaluationJob,
    subscriptionWindowExpiryJob,
    trialMachineExpiryJob,
    unclaimedAccountSweepJob,
    unverifiedInquiryCleanupJob,
    venueEventChangeNoticesJob,
    venueEventRemindersJob,
    venueEventsPastCleanupJob,
    venueGuestListRetentionJob,
    venueNewEventsDigestJob,
    venueReservationExpiryJob,
    venueReservationRetentionJob,
    viewMonthlyRollupJob,
    vipOnlyPromotionsPauseJob,
    vipPromotionsWeeklyDigestJob,
    whatsappInboundRecoveryJob,
    whatsappMessageRetentionJob,
    whatsappSpendAlertJob
} from './jobs/index.js';
import type { CronJobDefinition } from './types';

/**
 * Registry of all cron jobs
 * Jobs are registered by importing and adding them to this array
 */
export const cronJobs: CronJobDefinition[] = [
    billingReconciliationSweepJob,
    billingReconciliationSummaryJob,
    billingAgreementConsistencyCheckJob,
    billingCreationsSweepJob,
    billingDeferredCancellationRetryJob,
    billingPromoEndingNoticeJob,
    providerNotificationRetentionJob,
    // HOS-1512: the provider watch battery (weekly in staging, monthly in production).
    providerWatchBatteryJob,
    alertsDigestJob,
    exchangeRateFetchJob,
    destinationWeatherFetchJob,
    searchIndexRefreshJob,
    calendarSyncGoogleJob,
    calendarSyncIcalJob,
    pageRevalidationJob,
    archiveExpiredPromotionsJob,
    leadIntakeBackstopJob,
    mediaOrphanCleanupJob,
    mailDeliveryEventRetentionJob,
    manualInstallmentOpenJob,
    manualGraceExpiryJob,
    cloudinaryE2eCleanupJob,
    cloudinaryUsageWatchJob,
    commercialProposalRetentionJob,
    whatsappSpendAlertJob,
    conversationNotificationJob,
    conversationTokenReminderJob,
    conversationTokenCleanupJob,
    unverifiedInquiryCleanupJob,
    newsletterCloseCampaignsJob,
    newsletterScheduleTickJob,
    newsletterSignupReconciliationJob,
    notificationLogPurgeJob,
    notificationScheduleJob,
    // HOS-1423: the email outbox sender (unit U2).
    emailOutboxSenderJob,
    // HOS-3827: the direct email to a group.
    directEmailGroupSenderJob,
    // HOS-2780: the outbound integrations relay (translate step only in PR 1).
    integrationRelayJob,
    // HOS-2780 PR 5: the 400-day retention of integration events.
    integrationEventRetentionJob,
    cronRunPurgeJob,
    appLogPurgeJob,
    hostTradeStatsReconcileJob,
    hostTradeUsageExpiryJob,
    hostTradeUsageReminderJob,
    paymentWindowExpiryJob,
    planMigrationApplicationJob,
    planMigrationNoticeJob,
    referralQualificationSweepJob,
    subscriptionServiceEndJob,
    subscriptionPauseEndJob,
    subscriptionScheduledChangeJob,
    subscriptionSuccessionReevaluationJob,
    subscriptionRenewalNoticeJob,
    subscriptionGraceReminderJob,
    subscriptionWindowExpiryJob,
    trialMachineExpiryJob,
    entityViewsPurgeJob,
    // Must be registered alongside the purge, not later: it is the only thing
    // that survives it (HOS-1063 A-6, R-4).
    viewMonthlyRollupJob,
    refreshExternalReputationJob,
    pollApifyReputationRunsJob,
    listingCoverageReconcilerJob,
    listingInactivityArchiveJob,
    listingRemoteDeletionRetryJob,
    listingRetentionPassJob,
    // HOS-2033: provider cleanup of deleted, failed and abandoned hosted videos.
    accommodationVideoCleanupJob,
    // HOS-3066: the same cleanup for venue and experience hosted videos.
    listingVideoCleanupJob,
    // HOS-2101: the host AI questions panel's 12-month retention and weekly digest.
    aiListingQuestionsRetentionJob,
    aiQuestionsWeeklyDigestJob,
    // HOS-2335 D-13: 12-month retention of the assistant activity (mcp.tool.call only).
    mcpAuditRetentionJob,
    // HOS-354: 12-month retention of the account write register.
    accountWriteAuditRetentionJob,
    // HOS-3789: the changes made from the admin panel are kept 12 months.
    adminMutationAuditRetentionJob,
    // HOS-354: accounts created for a customer who never claimed them.
    unclaimedAccountSweepJob,
    // HOS-2347: Umami replays and heatmaps are purged after the configured retention.
    sessionRecordingRetentionJob,
    // HOS-3217: daily snapshot of the public sales stats page (before the 03:30 interaction purge).
    publicStatsSnapshotJob,
    // HOS-2267: hourly "Avisame" reminder of venue events.
    venueEventRemindersJob,
    // HOS-2269: five-minute change, suspension and resumption notices of venue events.
    venueEventChangeNoticesJob,
    // HOS-2254: past one-off venue events are deleted after 60 days.
    venueEventsPastCleanupJob,
    // HOS-2274: guest-list entries are anonymized 90 days after the occurrence date.
    venueGuestListRetentionJob,
    // HOS-2268: daily digest of new events to the followers of a venue.
    venueNewEventsDigestJob,
    // HOS-2275: unanswered reservation requests expire; guest PII is anonymized at 90 days.
    venueReservationExpiryJob,
    venueReservationRetentionJob,
    // HOS-1040: departure reservations expire unanswered; PII is anonymized at 90 days.
    experienceReservationExpiryJob,
    experienceReservationRetentionJob,
    // HOS-2589: the weekly VIP promotions digest and the «Solo VIP» pause sweep (D-8).
    vipPromotionsWeeklyDigestJob,
    vipOnlyPromotionsPauseJob,
    // HOS-2185 T-027: WhatsApp messages 30 days, spent link codes and pending actions 1 day.
    whatsappMessageRetentionJob,
    // HOS-2185 T-026: backstop for lost fire-and-forget WhatsApp processing (AC-4, R-6).
    whatsappInboundRecoveryJob,
    // HOS-2950: manual-only probes of the DB timeouts (never scheduled, touch no data).
    dbTimeoutsProbeBudgetJob,
    dbTimeoutsProbeIdleJob
];

/**
 * Get a cron job by name
 *
 * @param name - Unique name of the job
 * @returns Job definition if found, undefined otherwise
 *
 * @example
 * ```typescript
 * const job = getCronJob('cleanup-sessions');
 * if (job) {
 *   console.log(`Found job: ${job.description}`);
 * }
 * ```
 */
export const getCronJob = (name: string): CronJobDefinition | undefined => {
    return cronJobs.find((job) => job.name === name);
};

/**
 * Get all enabled cron jobs
 *
 * @returns Array of enabled job definitions
 *
 * @example
 * ```typescript
 * const enabledJobs = getEnabledCronJobs();
 * console.log(`${enabledJobs.length} jobs are enabled`);
 * ```
 */
export const getEnabledCronJobs = (): CronJobDefinition[] => {
    return cronJobs.filter((job) => job.enabled);
};
