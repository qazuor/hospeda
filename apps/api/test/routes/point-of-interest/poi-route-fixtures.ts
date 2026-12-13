/**
 * Shared fixtures for the public point-of-interest route tests.
 *
 * Every request in these tests must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before routing otherwise, and a test that omits it never
 * reaches the route it names (HOS-2805).
 *
 * @module test/routes/point-of-interest/poi-route-fixtures
 */

/** Transport headers every request needs to get past `validationMiddleware`. */
export const POI_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Stable id used across the point-of-interest route tests (valid UUID v4). */
export const POI_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** A row that satisfies `PointOfInterestPublicSchema`, plus internal fields it must strip. */
export const POI_ROW: Readonly<Record<string, unknown>> = {
    id: POI_ID,
    slug: 'plaza_ramirez',
    lat: -32.4825,
    long: -58.2372,
    type: 'BEACH',
    nameI18n: null,
    description: null,
    icon: null,
    isFeatured: false,
    isBuiltin: false,
    displayWeight: 50,
    hasOwnPage: false,
    descriptionI18n: null,
    address: null,
    // Internal fields the public schema must strip.
    createdById: '33333333-3333-4333-8333-333333333333',
    lifecycleState: 'ACTIVE'
};
