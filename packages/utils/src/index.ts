/**
 * Utility functions for the Hospeda monorepo
 * @module utils
 */

export * from './ai-quota-threshold';
export * from './array';
export * from './bot-user-agent';
export * from './calendar-date';
export * from './combine-unit-groups';
export * from './currency';
export * from './date';
export * from './fit-for-plan';
export * from './local-day';
export * from './location-key';
export * from './markdown-helpers';
export * from './match-search-items';
export * from './newsletter-links';
export * from './object';
export * from './pin-address';
export * from './redact-search-params';
export * from './sentry';
export * from './short-id';
export * from './string';
export * from './tiptap-renderer';
export * from './utc-date-math';
export * from './validation';
export * from './venue-event-material-state';
export * from './venue-event-occurrence';
export * from './venue-reminder-schedule';

// NOTE: `phone` (libphonenumber metadata) is also kept out of this barrel: import it
// via `@repo/utils/phone`, server-side only.
//
// NOTE: `safe-fetch` and `safe-fetch-ip` are intentionally NOT re-exported from
// this barrel. They are server-only modules (they import `undici` and
// `node:dns/promises`), and undici evaluates `process.versions.node` at module
// top-level — which throws `ReferenceError: process is not defined` in a browser
// bundle. Re-exporting them here pulled undici into every client bundle that
// imports anything from `@repo/utils` (e.g. `formatMicroUsd`), breaking the admin
// app. Import them via the dedicated subpath instead: `@repo/utils/safe-fetch`.
