/**
 * Shared fixtures for the exchange-rate route tests.
 *
 * Every request in these tests must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before authentication otherwise, and a test that omits
 * it never reaches the route it names (HOS-2805).
 *
 * @module test/routes/exchange-rates/exchange-rate-route-fixtures
 */
import { vi } from 'vitest';

/** Transport header every request needs to get past `validationMiddleware`. */
export const UA_HEADERS = { 'user-agent': 'vitest' } as const;

/** Headers for a JSON request body. */
export const JSON_HEADERS = { ...UA_HEADERS, 'content-type': 'application/json' } as const;

/** Stable ids used across the exchange-rate route tests. */
export const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
export const RATE_ID = '22222222-2222-4222-8222-222222222222';
export const CONFIG_ID = '33333333-3333-4333-8333-333333333333';

const NOW = '2026-01-01T00:00:00.000Z';

/**
 * Builds mock-actor headers for `x-mock-actor-*`.
 *
 * @param input.role - Role enum value of the mock actor (must be a real `RoleEnum` value).
 * @param input.permissions - Permission strings granted to the mock actor. Admin routes also
 *   need `access.apiAdmin` (or `access.panelAdmin`) before their own permission is checked.
 * @param input.json - Adds `content-type: application/json` when the request has a body.
 * @returns A header record that includes `user-agent`.
 */
export const actorHeaders = ({
    role,
    permissions,
    json = false
}: {
    readonly role: string;
    readonly permissions: readonly string[];
    readonly json?: boolean;
}): Record<string, string> => ({
    ...(json ? JSON_HEADERS : UA_HEADERS),
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': role,
    'x-mock-actor-permissions': JSON.stringify(permissions)
});

/**
 * A row that satisfies `ExchangeRateSchema`, with optional overrides.
 *
 * @param overrides - Fields to replace on the default row.
 * @returns A manual USD to ARS exchange rate row.
 */
export const makeRate = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    id: RATE_ID,
    fromCurrency: 'USD',
    toCurrency: 'ARS',
    rate: 1180.5,
    inverseRate: 0.00084712,
    rateType: 'blue',
    source: 'manual',
    isManualOverride: true,
    expiresAt: null,
    fetchedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
});

/**
 * A row that satisfies `ExchangeRateConfigSchema`, with optional overrides.
 *
 * @param overrides - Fields to replace on the default row.
 * @returns The default exchange-rate configuration.
 */
export const makeConfig = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    id: CONFIG_ID,
    defaultRateType: 'oficial',
    dolarApiFetchIntervalMinutes: 15,
    exchangeRateApiFetchIntervalHours: 6,
    showConversionDisclaimer: true,
    disclaimerText: null,
    enableAutoFetch: true,
    updatedAt: NOW,
    updatedById: null,
    ...overrides
});

/** A `ServiceOutput` error the way the services return it. */
export const serviceError = (code: string, message = code) => ({ error: { code, message } });

const installed: Array<() => void> = [];

/**
 * Installs a `vi.fn()` as a method on a service prototype.
 *
 * `test/setup.ts` replaces `@repo/service-core` with happy-path stubs that lack the
 * methods the exchange-rate routes call (`search`, `createManualOverride`,
 * `removeManualOverride`), so `vi.spyOn` cannot target them. Call
 * {@link restoreInstalledMethods} in `afterEach` to put the prototype back.
 *
 * @param input.proto - The prototype of the (stubbed) service class.
 * @param input.name - Method name to define.
 * @returns The mock installed under that name.
 */
export const installMethod = ({
    proto,
    name
}: {
    readonly proto: object;
    readonly name: string;
}) => {
    const previous = Object.getOwnPropertyDescriptor(proto, name);
    const mock = vi.fn();
    Object.defineProperty(proto, name, { value: mock, configurable: true, writable: true });
    installed.push(() => {
        if (previous) {
            Object.defineProperty(proto, name, previous);
        } else {
            Reflect.deleteProperty(proto, name);
        }
    });
    return mock;
};

/** Restores every prototype touched by {@link installMethod}. */
export const restoreInstalledMethods = (): void => {
    for (const restore of installed.splice(0).reverse()) {
        restore();
    }
};
