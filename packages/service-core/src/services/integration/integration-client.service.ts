/**
 * Outbound integration clients: creation, edition and credential rotation
 * (HOS-2780 spec 7.7, 7.9, 8.5).
 *
 * - **API key:** 32 random bytes, revealed once, stored only as its
 *   `HMAC-SHA256(pepper, key)` hex (the vault port computes it).
 * - **Signing secret:** 32 random bytes, revealed once, stored encrypted (it must be
 *   recoverable to sign).
 * - **Rotation:** the previous key keeps authenticating, and the previous secret keeps
 *   double-signing, for `graceHours` (default 24, at most 168; 0 revokes it at once).
 *
 * **Why plain functions and not a `BaseService` method:** `runWithLoggingAndValidation`
 * logs every method's RESULT, and the result of a creation or rotation carries the
 * plaintext key and secret. Neither value may ever be logged (spec 7.7), so these
 * functions validate with Zod and check permissions themselves, and log nothing.
 */

import { randomBytes } from 'node:crypto';
import {
    type IntegrationClientModel,
    type IntegrationEncryptedSecret,
    type IntegrationEventModel,
    integrationClientModel,
    integrationEventModel,
    type SelectIntegrationClient
} from '@repo/db';
import {
    CreateIntegrationClientInputSchema,
    type IntegrationClient,
    type IntegrationClientReveal,
    PermissionEnum,
    RotateIntegrationClientCredentialInputSchema,
    ServiceErrorCode,
    UpdateIntegrationClientInputSchema
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause.js';
import {
    type IntegrationHostResolver,
    validateIntegrationWebhookUrl
} from './integration-webhook-url';

/** Bytes of entropy of a generated API key or signing secret (spec 7.7). */
export const INTEGRATION_CREDENTIAL_BYTES = 32;

/**
 * Crypto port of the client service, implemented in `apps/api` over
 * `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` (its own blast radius, like the AI and social
 * vaults). Implementations throw when the master key is not configured.
 */
export interface IntegrationClientVault {
    /** `HMAC-SHA256(pepper, apiKey)` hex, the pepper derived from the master key. */
    readonly hashApiKey: (input: { readonly apiKey: string }) => string;
    /** Encrypts a signing secret for storage. */
    readonly encryptSecret: (input: { readonly plaintext: string }) => IntegrationEncryptedSecret;
    /** Decrypts a stored signing secret. */
    readonly decryptSecret: (input: IntegrationEncryptedSecret) => string;
}

/** Dependencies of the client service. */
export interface IntegrationClientServiceDeps {
    readonly vault: IntegrationClientVault;
    /** The clock every instant is read from. */
    readonly clock: { readonly now: () => Date };
    /** `NODE_ENV` of the process: decides the webhook URL rules. */
    readonly nodeEnv: string;
    /** Host resolver for the production public-address check; defaults to DNS. */
    readonly resolveHost?: IntegrationHostResolver;
    /** Credential generator; defaults to 32 random bytes in base64url. Tests inject it. */
    readonly generateCredential?: () => string;
    readonly clientModel?: IntegrationClientModel;
    readonly eventModel?: IntegrationEventModel;
}

/** 32 random bytes, base64url (43 characters, no padding). */
function defaultGenerateCredential(): string {
    return randomBytes(INTEGRATION_CREDENTIAL_BYTES).toString('base64url');
}

/** Throws FORBIDDEN unless the actor holds `permission` (never a role check). */
function requirePermission(actor: Actor, permission: PermissionEnum): void {
    if (actor.permissions.includes(permission)) return;
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        `Permission denied: ${permission} required`,
        undefined,
        'INTEGRATION_CLIENT_PERMISSION_DENIED'
    );
}

/** Parses an input or throws VALIDATION_ERROR with the Zod issues (paths and codes only). */
function parseInput<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
    const parsed = schema.safeParse(input);
    if (parsed.success) return parsed.data;
    throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid integration client input', {
        issues: parsed.error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            code: issue.code
        }))
    });
}

const ClientIdSchema = z.string().uuid();

/** The admin view of a client: no hash, no secret, no cursor. */
export function toIntegrationClientView(input: {
    readonly client: SelectIntegrationClient;
}): IntegrationClient {
    const { client } = input;
    return {
        id: client.id,
        slug: client.slug,
        name: client.name,
        active: client.active,
        webhookUrl: client.webhookUrl,
        eventTypes: [...client.eventTypes],
        scopes: [...client.scopes],
        previousApiKeyExpiresAt: client.previousApiKeyExpiresAt,
        previousSigningSecretExpiresAt: client.previousSigningSecretExpiresAt,
        createdAt: client.createdAt,
        updatedAt: client.updatedAt
    };
}

/** Refuses a webhook URL that breaks the spec 7.6 rules. */
async function assertWebhookUrl(input: {
    readonly url: string;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<void> {
    const check = await validateIntegrationWebhookUrl({
        url: input.url,
        nodeEnv: input.deps.nodeEnv,
        ...(input.deps.resolveHost ? { resolveHost: input.deps.resolveHost } : {})
    });
    if (check.ok) return;
    throw new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'The webhook URL is not allowed',
        { field: 'webhookUrl', reason: check.reason },
        `INTEGRATION_WEBHOOK_URL_${check.reason}`
    );
}

/** Loads a live client or throws NOT_FOUND. */
async function loadClient(input: {
    readonly id: string;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<SelectIntegrationClient> {
    const id = parseInput(ClientIdSchema, input.id);
    const client = await (input.deps.clientModel ?? integrationClientModel).findById({ id });
    if (!client) {
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            'Integration client not found',
            undefined,
            'INTEGRATION_CLIENT_NOT_FOUND'
        );
    }
    return client;
}

/** The grace period end of a rotation, or null when `graceHours` is 0. */
function graceEnd(input: { readonly now: Date; readonly graceHours: number }): Date | null {
    return input.graceHours === 0
        ? null
        : new Date(input.now.getTime() + input.graceHours * 60 * 60 * 1000);
}

/**
 * Lists the live clients. Requires `INTEGRATION_CLIENT_VIEW`.
 *
 * @param input - The actor and the dependencies.
 * @returns The clients, oldest first, without key hashes or secrets.
 * @throws ServiceError FORBIDDEN without the permission.
 */
export async function listIntegrationClients(input: {
    readonly actor: Actor;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<readonly IntegrationClient[]> {
    requirePermission(input.actor, PermissionEnum.INTEGRATION_CLIENT_VIEW);
    const clients = await (input.deps.clientModel ?? integrationClientModel).listLive();
    return clients.map((client) => toIntegrationClientView({ client }));
}

/**
 * The fan-out cursor a client starts from (on creation, re-activation, or gaining
 * a webhook): the highest `seq` committed now, so no older event is pushed (AC-15).
 *
 * It is read WITHOUT the relay lock, on purpose. `seq` is assigned under that lock,
 * in commit order, so a visible maximum implies every lower `seq` is committed: the
 * unlocked read can only come out LOW (an event committing at this same instant is
 * not seen yet), never high. Low means the client also gets the events emitted
 * concurrently with its creation, which is harmless; no event after the cursor is
 * ever lost. Likewise, if this reset races a fan-out that just advanced the
 * cursor, the window is fanned out again and the `(client_id, event_id)` UNIQUE
 * drops the duplicates. Taking the lock here would make an admin request wait on a
 * relay run for nothing.
 */
async function startingFanOutSeq(input: {
    readonly deps: IntegrationClientServiceDeps;
}): Promise<number> {
    return (input.deps.eventModel ?? integrationEventModel).readMaxSeq();
}

/**
 * Creates a client and reveals its API key and signing secret ONCE. Requires
 * `INTEGRATION_CLIENT_MANAGE`. The client's fan-out cursor starts at the current
 * highest event `seq`: a new client never gets older events by push.
 *
 * @param input - The actor, the create body and the dependencies.
 * @returns The client plus the plaintext key and secret.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR (body or webhook URL), ALREADY_EXISTS (slug taken).
 */
export async function createIntegrationClient(input: {
    readonly actor: Actor;
    readonly input: unknown;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<IntegrationClientReveal> {
    requirePermission(input.actor, PermissionEnum.INTEGRATION_CLIENT_MANAGE);
    const body = parseInput(CreateIntegrationClientInputSchema, input.input);
    const { deps } = input;
    if (body.webhookUrl) await assertWebhookUrl({ url: body.webhookUrl, deps });
    const clientModel = deps.clientModel ?? integrationClientModel;
    if (await clientModel.findBySlug({ slug: body.slug })) throw slugTaken();

    const generate = deps.generateCredential ?? defaultGenerateCredential;
    const apiKey = generate();
    const signingSecret = generate();
    const now = deps.clock.now();
    try {
        const client = await clientModel.insert({
            values: {
                slug: body.slug,
                name: body.name,
                active: body.active ?? true,
                webhookUrl: body.webhookUrl ?? null,
                eventTypes: [...body.eventTypes],
                scopes: [...body.scopes],
                apiKeyHash: deps.vault.hashApiKey({ apiKey }),
                signingSecretEnc: deps.vault.encryptSecret({ plaintext: signingSecret }),
                fanOutSeq: await startingFanOutSeq({ deps }),
                createdAt: now,
                updatedAt: now
            }
        });
        return { client: toIntegrationClientView({ client }), apiKey, signingSecret };
    } catch (error) {
        // A concurrent create of the same slug loses the race on the UNIQUE.
        if (extractPostgresErrorCause(error)?.code === '23505') throw slugTaken();
        throw error;
    }
}

function slugTaken(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'An integration client with this slug already exists',
        undefined,
        'INTEGRATION_CLIENT_SLUG_TAKEN'
    );
}

/**
 * Edits a client's name, webhook URL, subscribed types or `active` (spec 7.9).
 * Requires `INTEGRATION_CLIENT_MANAGE`. Re-activating a client, or giving a webhook to
 * a client that had none, moves its fan-out cursor to the current highest `seq`: what
 * happened while it was off is never pushed (it uses the feed or the backfill).
 *
 * @param input - The actor, the client id, the patch body and the dependencies.
 * @returns The updated client.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR, NOT_FOUND.
 */
export async function updateIntegrationClient(input: {
    readonly actor: Actor;
    readonly id: string;
    readonly input: unknown;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<IntegrationClient> {
    requirePermission(input.actor, PermissionEnum.INTEGRATION_CLIENT_MANAGE);
    const { deps } = input;
    const current = await loadClient({ id: input.id, deps });
    const body = parseInput(UpdateIntegrationClientInputSchema, input.input);
    if (body.webhookUrl) await assertWebhookUrl({ url: body.webhookUrl, deps });

    const reactivated = body.active === true && !current.active;
    const gainsWebhook = Boolean(body.webhookUrl) && current.webhookUrl === null;
    const updated = await (deps.clientModel ?? integrationClientModel).updateById({
        id: current.id,
        now: deps.clock.now(),
        patch: {
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.webhookUrl === undefined ? {} : { webhookUrl: body.webhookUrl }),
            ...(body.eventTypes === undefined ? {} : { eventTypes: [...body.eventTypes] }),
            ...(body.active === undefined ? {} : { active: body.active }),
            ...(reactivated || gainsWebhook ? { fanOutSeq: await startingFanOutSeq({ deps }) } : {})
        }
    });
    if (!updated) throw notFoundAfterWrite();
    return toIntegrationClientView({ client: updated });
}

/**
 * Rotates a client's API key and reveals the new one ONCE. The previous key keeps
 * authenticating for `graceHours`. Requires `INTEGRATION_CLIENT_MANAGE`.
 *
 * @param input - The actor, the client id, the rotation body and the dependencies.
 * @returns The client plus the plaintext new key.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR, NOT_FOUND.
 */
export async function rotateIntegrationClientKey(input: {
    readonly actor: Actor;
    readonly id: string;
    readonly input: unknown;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<IntegrationClientReveal> {
    requirePermission(input.actor, PermissionEnum.INTEGRATION_CLIENT_MANAGE);
    const { deps } = input;
    const current = await loadClient({ id: input.id, deps });
    const { graceHours } = parseInput(
        RotateIntegrationClientCredentialInputSchema,
        input.input ?? {}
    );
    const now = deps.clock.now();
    const expiresAt = graceEnd({ now, graceHours });
    const apiKey = (deps.generateCredential ?? defaultGenerateCredential)();
    const updated = await (deps.clientModel ?? integrationClientModel).updateById({
        id: current.id,
        now,
        patch: {
            apiKeyHash: deps.vault.hashApiKey({ apiKey }),
            previousApiKeyHash: expiresAt ? current.apiKeyHash : null,
            previousApiKeyExpiresAt: expiresAt
        }
    });
    if (!updated) throw notFoundAfterWrite();
    return { client: toIntegrationClientView({ client: updated }), apiKey };
}

/**
 * Rotates a client's signing secret and reveals the new one ONCE. While the previous
 * secret's grace period runs, every attempt is signed with both (`v1=<new>,v1=<old>`).
 * Requires `INTEGRATION_CLIENT_MANAGE`.
 *
 * @param input - The actor, the client id, the rotation body and the dependencies.
 * @returns The client plus the plaintext new secret.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR, NOT_FOUND.
 */
export async function rotateIntegrationClientSecret(input: {
    readonly actor: Actor;
    readonly id: string;
    readonly input: unknown;
    readonly deps: IntegrationClientServiceDeps;
}): Promise<IntegrationClientReveal> {
    requirePermission(input.actor, PermissionEnum.INTEGRATION_CLIENT_MANAGE);
    const { deps } = input;
    const current = await loadClient({ id: input.id, deps });
    const { graceHours } = parseInput(
        RotateIntegrationClientCredentialInputSchema,
        input.input ?? {}
    );
    const now = deps.clock.now();
    const expiresAt = graceEnd({ now, graceHours });
    const signingSecret = (deps.generateCredential ?? defaultGenerateCredential)();
    const updated = await (deps.clientModel ?? integrationClientModel).updateById({
        id: current.id,
        now,
        patch: {
            signingSecretEnc: deps.vault.encryptSecret({ plaintext: signingSecret }),
            previousSigningSecretEnc: expiresAt ? current.signingSecretEnc : null,
            previousSigningSecretExpiresAt: expiresAt
        }
    });
    if (!updated) throw notFoundAfterWrite();
    return { client: toIntegrationClientView({ client: updated }), signingSecret };
}

/** The client was soft-deleted between the read and the write. */
function notFoundAfterWrite(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        'Integration client not found',
        undefined,
        'INTEGRATION_CLIENT_NOT_FOUND'
    );
}
