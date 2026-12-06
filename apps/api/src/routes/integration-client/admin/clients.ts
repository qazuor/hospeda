/**
 * Admin routes of outbound integration clients (HOS-2780 spec 7.7, 7.9), mounted at
 * `/api/v1/admin/integrations/clients`. Reads need `INTEGRATION_CLIENT_VIEW`;
 * every mutation needs `INTEGRATION_CLIENT_MANAGE` and writes an audit record.
 *
 * Responses never carry the stored key hash or the signing secret. Creation and
 * rotation reveal the plaintext key or secret ONCE, in that response; the audit
 * record never contains it (the body logged is the request, which has none).
 *
 * The deliveries list, requeue and backfill routes are PR 5.
 *
 * @module routes/integration-client/admin/clients
 */

import {
    CreateIntegrationClientInputSchema,
    IntegrationClientRevealSchema,
    IntegrationClientSchema,
    PermissionEnum,
    RotateIntegrationClientCredentialInputSchema,
    UpdateIntegrationClientInputSchema
} from '@repo/schemas';
import {
    type Actor,
    createIntegrationClient,
    type IntegrationClientServiceDeps,
    listIntegrationClients,
    rotateIntegrationClientKey,
    rotateIntegrationClientSecret,
    updateIntegrationClient
} from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { env } from '../../../utils/env';
import { integrationVault } from '../../../utils/integration-vault';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';

const TAGS = ['Integrations - Clients'];

const ClientIdParams = { id: z.string().uuid('Client ID must be a valid UUID') };

/** The service dependencies of the admin routes, over the process env. */
function serviceDeps(): IntegrationClientServiceDeps {
    return { vault: integrationVault, clock: { now: () => new Date() }, nodeEnv: env.NODE_ENV };
}

/**
 * A webhook URL as the audit log keeps it: the query string and the fragment are
 * replaced by `[REDACTED]`, because a CRM may authenticate the hook with a token
 * there. Not a URL (it was validated before, so only defensively): kept as is.
 *
 * @param url - The webhook URL of the request body.
 * @returns The URL without its query string and fragment.
 */
export function redactAuditedWebhookUrl(url: string): string {
    try {
        const parsed = new URL(url);
        const hadSecretPart = parsed.search !== '' || parsed.hash !== '';
        parsed.search = '';
        parsed.hash = '';
        return hadSecretPart ? `${parsed.toString()}?[REDACTED]` : parsed.toString();
    } catch {
        return '[REDACTED]';
    }
}

/** The request body as audited: the webhook URL loses its query string. */
function auditedBody(body: unknown): unknown {
    if (body === null || typeof body !== 'object' || !('webhookUrl' in body)) return body;
    const { webhookUrl } = body as { readonly webhookUrl: unknown };
    return typeof webhookUrl === 'string'
        ? { ...body, webhookUrl: redactAuditedWebhookUrl(webhookUrl) }
        : body;
}

/**
 * Records one successful admin mutation. `requestBody` is the parsed request, which
 * never carries a key or a secret (they are generated server-side); the webhook URL
 * is recorded without its query string.
 */
function auditMutation(input: {
    readonly ctx: Context;
    readonly actor: Actor;
    readonly statusCode: number;
    readonly requestBody?: unknown;
}): void {
    auditLog({
        auditEvent: AuditEventType.ROUTE_MUTATION,
        actorId: input.actor.id,
        actorRole: input.actor.roles.join(','),
        method: input.ctx.req.method,
        path: input.ctx.req.path,
        statusCode: input.statusCode,
        ...(input.requestBody === undefined ? {} : { requestBody: auditedBody(input.requestBody) })
    });
}

/** GET /: every live client, without hashes or secrets. */
export const adminListIntegrationClientsRoute = createAdminRoute({
    method: 'get',
    path: '/',
    summary: 'List integration clients (admin)',
    description: 'Every live outbound integration client. Never returns key hashes or secrets.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW],
    responseSchema: z.object({ items: z.array(IntegrationClientSchema) }),
    handler: async (ctx) => ({
        items: await listIntegrationClients({
            actor: getActorFromContext(ctx),
            deps: serviceDeps()
        })
    })
});

/** POST /: create a client; reveals its API key and signing secret once. */
export const adminCreateIntegrationClientRoute = createAdminRoute({
    method: 'post',
    path: '/',
    summary: 'Create integration client (admin)',
    description:
        'Creates an outbound integration client. The response reveals the API key and the signing secret ONCE; they cannot be read again, only rotated.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestBody: CreateIntegrationClientInputSchema,
    responseSchema: IntegrationClientRevealSchema,
    handler: async (ctx, _params, body) => {
        const actor = getActorFromContext(ctx);
        const reveal = await createIntegrationClient({ actor, input: body, deps: serviceDeps() });
        auditMutation({ ctx, actor, statusCode: 201, requestBody: body });
        return reveal;
    }
});

/** PATCH /{id}: edit name, webhook URL, subscribed types or `active`. */
export const adminUpdateIntegrationClientRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}',
    summary: 'Update integration client (admin)',
    description:
        'Edits the name, webhook URL, subscribed event types or `active` of a client. Re-activating it, or giving it a webhook, never pushes what happened before.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestParams: ClientIdParams,
    requestBody: UpdateIntegrationClientInputSchema,
    responseSchema: IntegrationClientSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const client = await updateIntegrationClient({
            actor,
            id: params.id as string,
            input: body,
            deps: serviceDeps()
        });
        auditMutation({ ctx, actor, statusCode: 200, requestBody: body });
        return client;
    }
});

/** POST /{id}/rotate-key: new API key, revealed once; the old one lives `graceHours`. */
export const adminRotateIntegrationClientKeyRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/rotate-key',
    summary: 'Rotate integration client API key (admin)',
    description:
        'Issues a new API key, revealed ONCE. The previous key keeps working for `graceHours` (default 24, max 168; 0 revokes it at once).',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestParams: ClientIdParams,
    requestBody: RotateIntegrationClientCredentialInputSchema,
    requestBodyRequired: false,
    successStatusCode: 200,
    responseSchema: IntegrationClientRevealSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const reveal = await rotateIntegrationClientKey({
            actor,
            id: params.id as string,
            input: body ?? {},
            deps: serviceDeps()
        });
        auditMutation({ ctx, actor, statusCode: 200, requestBody: body });
        return reveal;
    }
});

/** POST /{id}/rotate-secret: new signing secret, revealed once; double-signing for `graceHours`. */
export const adminRotateIntegrationClientSecretRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/rotate-secret',
    summary: 'Rotate integration client signing secret (admin)',
    description:
        'Issues a new signing secret, revealed ONCE. Deliveries are signed with both secrets (`v1=<new>,v1=<old>`) for `graceHours` (default 24, max 168; 0 drops the old one at once).',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestParams: ClientIdParams,
    requestBody: RotateIntegrationClientCredentialInputSchema,
    requestBodyRequired: false,
    successStatusCode: 200,
    responseSchema: IntegrationClientRevealSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const reveal = await rotateIntegrationClientSecret({
            actor,
            id: params.id as string,
            input: body ?? {},
            deps: serviceDeps()
        });
        auditMutation({ ctx, actor, statusCode: 200, requestBody: body });
        return reveal;
    }
});
