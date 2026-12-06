/**
 * Authentication of outbound integration clients on the machine tier
 * `/api/v1/integrations/*` (HOS-2780 spec 7.8). `apiKeyMiddleware` stays
 * single-key; this one looks a client up by the hash of its key.
 *
 * 1. No `x-hospeda-integration-key` → 401.
 * 2. Hash the key; look up `api_key_hash = h OR (previous_api_key_hash = h AND
 *    previous_api_key_expires_at > now)`; none → 401. The found row's hash is still
 *    compared in constant time.
 * 3. `active = false` → 403.
 * 4. The route's scope is missing → 403.
 * 5. Sets `c.var.integrationClient` and a SYSTEM actor whose id is the client uuid.
 *
 * The key and its hash are never logged. A missing vault master key answers 401
 * (fail closed), the same as an unknown key, and logs the configuration gap.
 *
 * @module middlewares/integration-client-auth
 */

import { timingSafeEqual } from 'node:crypto';
import {
    type IntegrationClientModel,
    integrationClientModel,
    type SelectIntegrationClient
} from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import type { IntegrationClientVault } from '@repo/service-core';
import type { Context, MiddlewareHandler } from 'hono';
import { integrationVault } from '../utils/integration-vault';
import { apiLogger } from '../utils/logger';
import { createKeyedRateLimitMiddleware } from './rate-limit';

/** Header carrying the client key (contract v1). */
export const INTEGRATION_CLIENT_KEY_HEADER = 'x-hospeda-integration-key';

/** Requests per minute allowed per client (spec 7.8). */
export const INTEGRATION_CLIENT_RATE_LIMIT_PER_MINUTE = 120;

/** A scope a machine route requires. */
export type IntegrationClientScope = 'events:read' | 'catalog:read';

/** Input of {@link integrationClientAuth}. */
export interface IntegrationClientAuthInput {
    readonly scope: IntegrationClientScope;
    readonly vault?: Pick<IntegrationClientVault, 'hashApiKey'>;
    readonly clientModel?: IntegrationClientModel;
    readonly now?: () => Date;
}

function errorBody(code: 'UNAUTHORIZED' | 'FORBIDDEN', message: string) {
    return { success: false as const, error: { code, message } };
}

/** Constant-time equality of two hex digests. */
function sameHash(a: string, b: string): boolean {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/**
 * Authenticates an integration client for one scope.
 *
 * @param input - The required scope, and optional vault, model and clock for tests.
 * @returns The middleware.
 */
export function integrationClientAuth(input: IntegrationClientAuthInput): MiddlewareHandler {
    const vault = input.vault ?? integrationVault;
    const now = input.now ?? (() => new Date());
    return async (c, next) => {
        // Resolved per request, not at mount: route modules load before the DB exists.
        const clientModel = input.clientModel ?? integrationClientModel;
        const provided = c.req.header(INTEGRATION_CLIENT_KEY_HEADER);
        if (!provided) {
            return c.json(errorBody('UNAUTHORIZED', 'Missing integration key'), 401);
        }
        let apiKeyHash: string;
        try {
            apiKeyHash = vault.hashApiKey({ apiKey: provided });
        } catch {
            apiLogger.warn(
                { reason: 'INTEGRATION_VAULT_NOT_CONFIGURED' },
                'Integration client auth: HOSPEDA_INTEGRATION_VAULT_MASTER_KEY is not set; rejecting'
            );
            return c.json(errorBody('UNAUTHORIZED', 'Invalid integration key'), 401);
        }
        const at = now();
        const client = await clientModel.findByApiKeyHash({ apiKeyHash, now: at });
        const matches =
            client !== null &&
            (sameHash(client.apiKeyHash, apiKeyHash) ||
                (client.previousApiKeyHash !== null &&
                    client.previousApiKeyExpiresAt !== null &&
                    client.previousApiKeyExpiresAt.getTime() > at.getTime() &&
                    sameHash(client.previousApiKeyHash, apiKeyHash)));
        if (!client || !matches) {
            return c.json(errorBody('UNAUTHORIZED', 'Invalid integration key'), 401);
        }
        if (!client.active) {
            return c.json(errorBody('FORBIDDEN', 'Integration client is inactive'), 403);
        }
        if (!client.scopes.includes(input.scope)) {
            return c.json(errorBody('FORBIDDEN', `Missing scope ${input.scope}`), 403);
        }
        c.set('integrationClient', client);
        c.set('actor', {
            id: client.id,
            name: client.name,
            roles: [RoleEnum.SYSTEM],
            permissions: [],
            _isSystemActor: false
        });
        await next();
        return undefined;
    };
}

/**
 * Rate limit of the machine tier: 120 requests/min per authenticated client
 * (spec 7.8). Mount AFTER {@link integrationClientAuth}: it keys by the client id.
 */
export const integrationClientRateLimit = createKeyedRateLimitMiddleware({
    requests: INTEGRATION_CLIENT_RATE_LIMIT_PER_MINUTE,
    windowMs: 60_000,
    keyPrefix: 'integration-client',
    keyExtractor: (c: Context) => {
        const client: SelectIntegrationClient | undefined = c.get('integrationClient');
        return client?.id ?? null;
    }
});
