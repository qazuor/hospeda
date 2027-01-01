/**
 * @file dom-test-files.ts
 * @description The `*.test.ts` files of this app that need a DOM (HOS-2809 T-8.2).
 *
 * The app's vitest config runs two projects:
 *
 * - `unit-node` runs every `*.test.ts` in the `node` environment, minus this list;
 * - `unit-dom` runs every `*.test.tsx`, plus this list, in `jsdom`.
 *
 * Booting jsdom costs every test file roughly a fifth of its runtime, so a test
 * file that only exercises logic should not pay for it.
 *
 * The list was built empirically: every `*.test.ts` ran once under `node`, and
 * the files that failed there were listed here. A NEW `*.test.ts` lands in
 * `unit-node` by default; if it touches `window`, `document` or a React
 * renderer it fails with `window is not defined` (or `document is not
 * defined`). Add it here when that happens. Never move a file here to hide a
 * failure that also happens under jsdom.
 *
 * Paths are relative to the app root, exactly as vitest's `include` expects.
 */
export const DOM_TEST_FILES: readonly string[] = [
    'src/features/content/components/__tests__/TranslationSection.api.test.ts',
    'src/components/entity-list/filters/__tests__/useFilterState-range.test.ts',
    'src/components/entity-list/filters/__tests__/useFilterState.test.ts',
    'src/components/newsletter/RichTextEditor.v3-roundtrip.test.ts',
    'src/features/accommodations/hooks/__tests__/useAccommodationImportStatusQuery.test.ts',
    'src/features/accommodations/hooks/__tests__/useAccommodationMedia.test.ts',
    'src/features/accommodations/hooks/__tests__/useAccommodationOccupancyQuery.test.ts',
    'src/features/accommodations/hooks/__tests__/useAiTextImprove.test.ts',
    'src/features/ai-settings/__tests__/hooks.sync-models-preflight.test.ts',
    'src/features/billing-cancellation/hooks/__tests__/useSubscriptionCancellation.test.ts',
    'src/features/billing-reconciliation/hooks/__tests__/useLiftReconciliationMark.test.ts',
    'src/features/billing-revocation/hooks/__tests__/useSubscriptionRevocation.test.ts',
    'src/features/billing-revocation/hooks/__tests__/useSubscriptionStatus.test.ts',
    'src/features/conversations/hooks/__tests__/useUnreadCount.test.ts',
    'test/features/conversations/conversation-filters.test.ts',
    'test/features/sponsorships/useSponsorshipQueries.test.ts',
    'src/features/experience/__tests__/useExperienceQuery.test.ts',
    'src/features/faqs/hooks/__tests__/useFaqs.test.ts',
    'src/features/host-trades/__tests__/host-trades-config.test.ts',
    'src/features/host-trades/__tests__/useHostTradeQuery.test.ts',
    'src/features/listing/hooks/__tests__/useListingMedia.test.ts',
    'src/features/listing/hooks/__tests__/useModerateListingMutation.test.ts',
    'src/features/listing/hooks/__tests__/useVerifyMutation.test.ts',
    'src/features/listing/hooks/__tests__/usePurgeListingOnRequestMutation.test.ts',
    'src/features/partners/hooks/__tests__/usePartnerEmptyPresenceMutation.test.ts',
    'src/features/partners/hooks/__tests__/usePartnerManualPayments.test.ts',
    'src/features/users/hooks/__tests__/useAccountClosure.test.ts',
    'src/features/users/hooks/__tests__/useGrantTrialDays.test.ts',
    'src/features/users/hooks/__tests__/useUserTrialSummaries.test.ts',
    'src/features/venue/__tests__/useVenueQuery.test.ts',
    'src/hooks/__tests__/use-entity-view-stats.test.ts',
    'src/hooks/__tests__/use-views-batch.test.ts',
    'src/lib/whats-new/render-markdown.test.ts',
    'test/components/entity-form/fields/RichTextField.v3-roundtrip.test.ts',
    'test/components/entity-list/createEntityApi.test.ts',
    'test/hooks/use-current-role-config.test.ts',
    'test/hooks/use-current-section.test.ts',
    'test/hooks/use-platform-setting.test.ts',
    'test/hooks/use-tours.test.ts',
    'test/hooks/use-visible-sidebar-items.test.ts',
    'test/lib/analytics/umami-client.test.ts',
    'test/lib/analytics/umami-first-pageview.test.ts',
    'test/lib/api/query-client.reporting.test.ts',
    'test/lib/api/query-client.test.ts',
    'test/lib/errors/error-reporter.privacy.test.ts',
    'test/lib/errors/parse-api-validation-errors.messages.test.ts',
    'test/lib/sentry/sentry.config.test.ts',
    'test/router.csp-nonce.test.ts'
];
