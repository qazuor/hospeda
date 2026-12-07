/**
 * Admin routes of outbound integration clients (HOS-2780 spec 7.7, 7.9), mounted at
 * `/api/v1/admin/integrations/clients`. Reads need `INTEGRATION_CLIENT_VIEW`;
 * every mutation needs `INTEGRATION_CLIENT_MANAGE` and writes an audit record.
 *
 * Responses never carry the stored key hash or the signing secret. Creation and
 * rotation reveal the plaintext key or secret ONCE, in that response; the audit
 * record never contains it (the body logged is the request, which has none).
 *
 * PR 5 adds per-client delivery counts and the backfill backlog age to the list, and
 * the historical backfill (`POST /{id}/backfill`): a dry run answers its report, a real
 * run starts in the background (202) and records its result in the audit log. The
 * deliveries and quarantined events routes live in `./deliveries.ts` and `./events.ts`.
 *
 * @module routes/integration-client/admin/clients
 */

import {
    CreateIntegrationClientInputSchema,
    IntegrationBackfillInputSchema,
    IntegrationBackfillResponseSchema,
    IntegrationClientListResponseSchema,
    IntegrationClientRevealSchema,
    IntegrationClientSchema,
    PermissionEnum,
    RotateIntegrationClientCredentialInputSchema,
    ServiceErrorCode,
    UpdateIntegrationClientInputSchema
} from '@repo/schemas';
import {
    type Actor,
    createIntegrationClient,
    type IntegrationClientServiceDeps,
    listIntegrationClientsForAdmin,
    prepareIntegrationClientBackfill,
    rotateIntegrationClientKey,
    rotateIntegrationClientSecret,
    updateIntegrationClient
} from '@repo/service-core';
import type { Context } from 'hono';
import {
    auditIntegrationBackfill,
    summarizeIntegrationBackfillError,
    summarizeIntegrationBackfillReport
} from '../../../services/integration/integration-backfill-audit';
import {
    INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE_REASON,
    integrationBackfillDryRunCommand,
    integrationBackfillDryRunPolicy
} from '../../../services/integration/integration-backfill-dry-run-policy';
import {
    type IntegrationBackfillRunOutcome,
    integrationBackfillRunner
} from '../../../services/integration/integration-backfill-runner';
import { buildIntegrationTranslatorDeps } from '../../../services/integration/integration-translator-deps';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { env } from '../../../utils/env';
import { integrationVault } from '../../../utils/integration-vault';
import { apiLogger } from '../../../utils/logger';
import { createErrorResponse } from '../../../utils/response-helpers';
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
 * Records one successful admin mutation of the integrations surface (clients,
 * deliveries, backfill). `requestBody` is the parsed request, which never carries a
 * key or a secret (they are generated server-side); a webhook URL is recorded without
 * its query string.
 *
 * @param input - The request context, the actor, the status code and the parsed body.
 */
export function auditIntegrationAdminMutation(input: {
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

/** GET /: every live client with its delivery counts, without hashes or secrets. */
export const adminListIntegrationClientsRoute = createAdminRoute({
    method: 'get',
    path: '/',
    summary: 'List integration clients (admin)',
    description:
        'Every live outbound integration client, with its pending/failed/dead delivery counts, plus the age in seconds of the oldest untranslated fact (global; null when none is pending). Never returns key hashes or secrets.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW],
    responseSchema: IntegrationClientListResponseSchema,
    handler: async (ctx) =>
        listIntegrationClientsForAdmin({
            actor: getActorFromContext(ctx),
            deps: { clock: { now: () => new Date() } }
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
        auditIntegrationAdminMutation({ ctx, actor, statusCode: 201, requestBody: body });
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
        auditIntegrationAdminMutation({ ctx, actor, statusCode: 200, requestBody: body });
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
        auditIntegrationAdminMutation({ ctx, actor, statusCode: 200, requestBody: body });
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
        auditIntegrationAdminMutation({ ctx, actor, statusCode: 200, requestBody: body });
        return reveal;
    }
});

/** The request a background backfill came from, captured before the response is sent. */
interface BackfillRequestOrigin {
    readonly actor: Actor;
    readonly method: string;
    readonly path: string;
    readonly requestBody: unknown;
}

/**
 * Logs and audits the end of a background backfill run: its report, or the class and
 * code of the error it threw (never the message, which can carry row values).
 *
 * @param input - Where the run came from and how it ended.
 */
export function reportIntegrationBackfillRun(input: {
    readonly origin: BackfillRequestOrigin;
    readonly outcome: IntegrationBackfillRunOutcome;
}): void {
    const { origin, outcome } = input;
    const result = outcome.ok
        ? summarizeIntegrationBackfillReport({ report: outcome.report, runId: outcome.runId })
        : summarizeIntegrationBackfillError({ error: outcome.error, runId: outcome.runId });
    if (outcome.ok) {
        apiLogger.info(result, '[integrations] background backfill completed');
    } else {
        apiLogger.error(result, '[integrations] background backfill failed');
    }
    auditIntegrationBackfill({
        actorId: origin.actor.id,
        actorRole: origin.actor.roles.join(','),
        method: origin.method,
        path: origin.path,
        statusCode: outcome.ok ? 200 : 500,
        requestBody: origin.requestBody,
        result
    });
}

/**
 * POST /{id}/backfill: emit the historical events (spec 7.11). `dryRun` answers its
 * report at once (200), unless the run would read more source rows than
 * `integrationBackfillDryRunPolicy.maxSourceRows()` (422, pointing to the script: a
 * synchronous dry run that large would outlive the proxy's 100 seconds). A real run
 * starts in the background and answers 202 with its `runId`, and its result goes to
 * the audit log when it ends. A second real run while one goes on in this process
 * answers 409.
 */
export const adminBackfillIntegrationClientRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/backfill',
    summary: 'Run the integrations historical backfill (admin)',
    description:
        'Emits the historical events (`historical: true`, never pushed) for users, listings, trials, subscriptions, covered periods, executed refunds, chargebacks and recorded plan changes, through the same translators as live capture. Idempotent: an event already stored is skipped. `dryRun: true` only counts and answers the report (200); its counts are an upper bound of what a real run inserts (it drains nothing and defers nothing). A dry run over more than 20,000 source rows is refused with 422 (`reason: INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE`, `details.command`): run `pnpm integrations:backfill --client=<slug> --dry-run` instead. A real run starts in the background of the API process and answers 202 with its `runId`; its result (inserted, skipped and failures per type) is written to the audit log when it ends. 409 while another run goes on in the same process. For large loads, prefer the `pnpm integrations:backfill` script.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestParams: ClientIdParams,
    requestBody: IntegrationBackfillInputSchema,
    requestBodyRequired: false,
    successStatusCode: (result) =>
        typeof result === 'object' && result !== null && 'started' in result ? 202 : 200,
    responseSchema: IntegrationBackfillResponseSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const requestBody = body ?? {};
        const prepared = await prepareIntegrationClientBackfill({
            actor,
            client: { clientId: params.id as string },
            input: requestBody,
            deps: {
                clock: { now: () => new Date() },
                translatorDeps: buildIntegrationTranslatorDeps()
            }
        });
        const origin: BackfillRequestOrigin = {
            actor,
            method: ctx.req.method,
            path: ctx.req.path,
            requestBody
        };
        if (prepared.dryRun) {
            // Synchronous: refuse it before it can outlive the proxy's 100 s (524).
            const sourceRows = await prepared.countSourceRows();
            const maxSourceRows = integrationBackfillDryRunPolicy.maxSourceRows();
            if (sourceRows > maxSourceRows) {
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message:
                            'Too many rows for a dry run in the admin panel; run the integrations:backfill script with --dry-run',
                        reason: INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE_REASON,
                        details: {
                            sourceRows,
                            maxSourceRows,
                            command: integrationBackfillDryRunCommand({
                                clientSlug: prepared.clientSlug
                            })
                        }
                    },
                    ctx,
                    422
                );
            }
            const report = await prepared.execute();
            auditIntegrationBackfill({
                actorId: actor.id,
                actorRole: actor.roles.join(','),
                method: origin.method,
                path: origin.path,
                statusCode: 200,
                requestBody,
                result: summarizeIntegrationBackfillReport({ report })
            });
            return report;
        }
        const decision = integrationBackfillRunner.start({
            execute: prepared.execute,
            onSettled: (outcome) => reportIntegrationBackfillRun({ origin, outcome })
        });
        if (!decision.started) {
            throw Object.assign(new Error('An integrations backfill is already running'), {
                statusCode: 409,
                code: 'CONFLICT',
                details: { holderRunId: decision.holderRunId }
            });
        }
        auditIntegrationAdminMutation({ ctx, actor, statusCode: 202, requestBody });
        return { started: true as const, runId: decision.runId };
    }
});
