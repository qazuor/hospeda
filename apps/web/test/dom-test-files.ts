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
    'test/components/account/useCollectionMutation.test.ts',
    'test/components/billing/comparison-scroll.test.ts',
    'test/components/billing/strip-mercadopago-return-params.test.ts',
    'test/components/host/editor/RichTextEditor.v3-roundtrip.test.ts',
    'test/components/host/editor/use-accommodation-section-form.duplicate-location.test.ts',
    'test/components/host/editor/use-accommodation-section-form.test.ts',
    'test/components/shared/navigation/nav-progress.test.ts',
    'test/hooks/use-account-permissions.test.ts',
    'test/hooks/use-ai-text-improve.test.ts',
    'test/hooks/use-ai-usage.test.ts',
    'test/hooks/use-import-status.test.ts',
    'test/hooks/use-reputation-status.test.ts',
    'test/hooks/use-whats-new.test.ts',
    'test/hooks/useAccommodationChat.test.ts',
    'test/hooks/useCompareGuard.test.ts',
    'test/hooks/useCompareGuard.verticals.test.ts',
    'test/hooks/useGeocoding.test.ts',
    'test/hooks/useListingPlanGate.fresh-read.test.ts',
    'test/hooks/useMyEntitlements.test.ts',
    'test/hooks/useReviewDimensionVotes.test.ts',
    'test/hooks/useSearchChat.test.ts',
    'test/hooks/useSearchChat.history.test.ts',
    'test/hooks/useVisualViewportInset.test.ts',
    'test/layouts/mobile-dock.test.ts',
    'test/lib/account-nav-collapse.test.ts',
    'test/lib/account-tab-bar/account-tab-bar-autohide.test.ts',
    'test/lib/account/receipt-links.test.ts',
    'test/lib/ai-search/render-chat-markdown.test.ts',
    'test/lib/analytics/interaction-capture.test.ts',
    'test/lib/analytics/sanitize-tracked-url.test.ts',
    'test/lib/analytics/tracking-mode.test.ts',
    'test/lib/analytics/umami-tracking-mode-all.test.ts',
    'test/lib/analytics/umami-client-identify-order.test.ts',
    'test/lib/analytics/umami-client.test.ts',
    'test/lib/analytics/umami-first-pageview-gate.test.ts',
    'test/lib/analytics/umami-loader.test.ts',
    'test/lib/analytics/umami-pageview.test.ts',
    'test/lib/analytics/umami-recorder.test.ts',
    'test/lib/analytics/view-capture.test.ts',
    'test/lib/api/client.test.ts',
    'test/lib/auth-cache.test.ts',
    'test/lib/auth-client.session-teardown.test.ts',
    'test/lib/billing/refresh-subscription-card.test.ts',
    'test/lib/dialog-history.claim-popstate.test.ts',
    'test/lib/dialog-history.init.test.ts',
    'test/lib/dialog-history.pop-guard.test.ts',
    'test/lib/dialog-history.raw-claim.test.ts',
    'test/lib/dialog-history.test.ts',
    'test/lib/feedback/feedback-nav-bootstrap.test.ts',
    'test/lib/focus-trap.test.ts',
    'test/lib/forms/build-field-id.test.ts',
    'test/lib/forms/focus-first-invalid-field.test.ts',
    'test/lib/forms/leave-warning-coordination.test.ts',
    'test/lib/forms/use-scroll-into-view-when.test.ts',
    'test/lib/forms/use-single-flight.test.ts',
    'test/lib/forms/use-unsaved-changes-guard.test.ts',
    'test/lib/forms/use-zod-form.test.ts',
    'test/lib/help/help-tabs.test.ts',
    'test/lib/help/help-toc.test.ts',
    'test/lib/i18n.test.ts',
    'test/lib/listing-contact/listing-contact-events.test.ts',
    'test/lib/listing-preview/read-only-snippet.test.ts',
    'test/lib/listing/listing-qr-page.test.ts',
    'test/lib/mobile-dock/mobile-dock-autohide.test.ts',
    'test/lib/mobile-dock/mobile-dock-measure.test.ts',
    'test/lib/navigation/header-prefs-placement.test.ts',
    'test/lib/navigation/sign-out.test.ts',
    'test/lib/pending-action.test.ts',
    'test/lib/pending-items-cache.test.ts',
    'test/lib/post-auth-redirect.test.ts',
    'test/lib/promotions/promotion-seed.test.ts',
    'test/lib/refresh-conversation-thread.test.ts',
    'test/lib/scroll-reveal.test.ts',
    'test/lib/sign-out.test.ts',
    'test/lib/theme.test.ts',
    'test/lib/tour-driver.test.ts',
    'test/lib/ui/tab-scroll-fade.test.ts',
    'test/lib/units/unit-search-scroll.test.ts',
    'test/lib/whats-new/render-markdown.test.ts',
    'test/pages/hos2655-audit.test.ts',
    'test/pages/listing-navigation.test.ts',
    'test/scripts/image-fallback.test.ts',
    'test/sentry.client.config.test.ts',
    'test/static-guards/feedback-lazy-css.test.ts',
    'test/store/compare-store.test.ts',
    'test/store/compare-store.verticals.test.ts',
    'test/store/favorites-store.test.ts'
];
