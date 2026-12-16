/**
 * Barrel exports for the accommodation-external-reputation service directory
 * (SPEC-237).
 *
 * Exposes the two SPEC-237 services plus the adapter registry so consumers
 * (API routes, cron jobs) import from a single path.
 *
 * @module services/accommodation-external-reputation
 */

export { AccommodationExternalListingService } from './accommodation-external-listing.service.js';
export type {
    AccommodationExternalReputationServiceDeps,
    RefreshFailureEntry,
    RefreshResult
} from './accommodation-external-reputation.service.js';
export { AccommodationExternalReputationService } from './accommodation-external-reputation.service.js';
export * from './adapters/index.js';
export type {
    WorkingReputationListing,
    WorkingReputationResultInput
} from './is-working-reputation-result.js';
export { isWorkingReputationResult } from './is-working-reputation-result.js';
export { REPUTATION_PERMISSIONS } from './reputation-scope.js';
