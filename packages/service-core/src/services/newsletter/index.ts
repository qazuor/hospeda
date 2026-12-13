/**
 * Newsletter service barrel (SPEC-101).
 *
 * Aggregates every newsletter service so the rest of the monorepo (the API
 * routes, the BullMQ worker, the admin handlers) can import from a single
 * stable entry point.
 */

export * from './dynamic/index.js';
export * from './newsletter-attribution.js';
export * from './newsletter-bulk-subscribe.js';
export * from './newsletter-campaign.permissions.js';
export * from './newsletter-campaign.service.js';
export * from './newsletter-delivery.service.js';
export {
    type NewsletterSignupAccount,
    reconcileSignupNewsletter,
    retrySignupNewsletter
} from './newsletter-signup-reconciliation';
export * from './newsletter-subscriber.permissions.js';
export * from './newsletter-subscriber.service.js';
export * from './newsletter-token.helpers.js';
export * from './newsletter-tracking.service.js';
export * from './schedule/newsletter-schedule.service.js';
export * from './schedule/newsletter-schedule-admin.service.js';
export * from './schedule/newsletter-schedule-optout.service.js';
export * from './schedule/schedule-calendar.js';
export * from './schedule/schedule-tick.service.js';
export * from './schedule/simulate-run.js';
