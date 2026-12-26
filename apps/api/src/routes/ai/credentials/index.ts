/**
 * Admin AI credentials routes (SPEC-173 T-026).
 *
 * Manages encrypted AI provider API keys via the credential vault.
 * All routes require `AI_SETTINGS_MANAGE` permission (SUPER_ADMIN-only).
 *
 * Routes:
 * - GET  /                          — paginated list of masked credentials
 * - POST /                          — create (encrypt + store) a new credential
 * - POST /sync-models/preview       — preview a NOT-YET-SAVED key's model catalog (BETA-129)
 * - POST /{providerId}/rotate       — rotate an existing credential in-place
 * - POST /{providerId}/sync-models  — detect + merge the provider's model catalog (HOS-94)
 * - PATCH /{providerId}             — update label and metadata (and the key, if the server changes)
 * - DELETE /{providerId}            — soft-delete an existing credential
 *
 * SECURITY: plaintext keys, ciphertext, IV, and authTag NEVER appear in any
 * response.  Only the masked subset (`id`, `providerId`, `label`, `metadata`,
 * timestamps) is exposed.
 *
 * @module routes/ai/credentials
 */

import {
    AiCredentialCreateInputSchema,
    AiCredentialMaskedSchema,
    AiCredentialMutationResultSchema,
    AiCredentialRotateInputSchema,
    AiCredentialUpdateInputSchema,
    AiSyncModelsPreflightInputSchema,
    AiSyncModelsResultSchema,
    PermissionEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { z } from 'zod';
import { getClientIp } from '../../../middlewares/rate-limit.js';
import {
    createAiProviderCredential,
    deleteAiProviderCredential,
    listAiProviderCredentials,
    rotateAiProviderCredential,
    updateCredentialMetadata
} from '../../../services/ai-credential-vault.service.js';
import {
    syncAiProviderModels,
    syncAiProviderModelsPreflight
} from '../../../services/ai-sync-models.service.js';
import { getActorFromContext } from '../../../utils/actor.js';
import { createRouter } from '../../../utils/create-app.js';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination.js';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory.js';

// ---------------------------------------------------------------------------
// Query schema for list route
// ---------------------------------------------------------------------------

/** Query params accepted by the credential list endpoint. */
const CredentialListQuerySchema = z.object({
    includeDeleted: z
        .enum(['true', 'false'])
        .transform((v) => v === 'true')
        .optional()
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * GET /api/v1/admin/ai/credentials
 * Paginated list of masked AI provider credentials.
 * Never returns ciphertext, IV, or authTag.
 */
const listCredentialsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List AI provider credentials',
    description:
        'Returns paginated, masked AI provider credentials. ' +
        'Sensitive fields (ciphertext, iv, authTag) are excluded. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestQuery: CredentialListQuerySchema.shape,
    responseSchema: AiCredentialMaskedSchema,
    handler: async (_c, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query ?? {});
        // After the route factory's Zod validation, includeDeleted is a boolean.
        // We also guard against the raw string form for test compatibility.
        const rawIncludeDeleted = query?.includeDeleted;
        const includeDeleted = rawIncludeDeleted === true || rawIncludeDeleted === 'true';

        const result = await listAiProviderCredentials({ includeDeleted });
        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const allItems = result.data?.items ?? [];
        const total = result.data?.total ?? 0;
        const start = (page - 1) * pageSize;
        const items = allItems.slice(start, start + pageSize);

        return {
            items,
            pagination: getPaginationResponse(total, { page, pageSize })
        };
    }
});

/**
 * POST /api/v1/admin/ai/credentials
 * Creates a new encrypted AI provider credential.
 * Returns only { id, providerId } — NEVER the plaintext key or ciphertext.
 */
const createCredentialRoute = createAdminRoute({
    method: 'post',
    path: '/',
    summary: 'Create AI provider credential',
    description:
        'Encrypts a plaintext API key and stores it in the credential vault. ' +
        'Returns only the credential ID and provider ID — never the plaintext. ' +
        'Fails with 422 when an active credential already exists for the provider. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestBody: AiCredentialCreateInputSchema,
    responseSchema: AiCredentialMutationResultSchema,
    successStatusCode: 201,
    handler: async (c, _params, body) => {
        const actor = getActorFromContext(c);
        const ipAddress = getClientIp({ c }) ?? null;
        const parsed = AiCredentialCreateInputSchema.parse(body);

        const result = await createAiProviderCredential({
            actor,
            ipAddress,
            providerId: parsed.providerId,
            plaintextKey: parsed.plaintextKey,
            label: parsed.label,
            metadata: parsed.metadata
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        // Only id + providerId — no plaintext, no ciphertext.
        return { id: result.data.id, providerId: result.data.providerId };
    }
});

/**
 * POST /api/v1/admin/ai/credentials/sync-models/preview
 * Previews a NOT-YET-SAVED provider key's model catalog (BETA-129 part 1).
 *
 * Lets an admin sync a provider's models in the "create credential" dialog
 * BEFORE the key is encrypted and stored — unlike
 * `POST /{providerId}/sync-models`, there is no stored credential to decrypt
 * yet, so the caller supplies the just-typed `plaintextKey` (and optionally
 * `baseURL`, required by self-hosted providers like Ollama) directly in the
 * request body. Same fetch/filter/merge core as the stored-credential route;
 * persists NOTHING and never logs or echoes the key back.
 *
 * A static path (not `/{providerId}/...`) since no credential row exists yet
 * to key off of.
 */
const syncModelsPreflightRoute = createAdminRoute({
    method: 'post',
    path: '/sync-models/preview',
    summary: 'Preview AI provider models for a not-yet-saved key',
    description:
        "Calls the provider's live list-models endpoint using a just-typed, " +
        'not-yet-saved API key from the request body, filters the response to ' +
        'chat/text-capable models, and merges it with the curated ' +
        'KNOWN_PROVIDERS catalog (annotated by source: detected, curated, or ' +
        'both). Persists nothing and never returns the key. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestBody: AiSyncModelsPreflightInputSchema,
    responseSchema: AiSyncModelsResultSchema,
    handler: async (_c, _params, body) => {
        const parsed = AiSyncModelsPreflightInputSchema.parse(body);

        const result = await syncAiProviderModelsPreflight({
            providerId: parsed.providerId,
            plaintextKey: parsed.plaintextKey,
            ...(parsed.baseURL === undefined ? {} : { baseURL: parsed.baseURL })
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return result.data;
    }
});

/**
 * POST /api/v1/admin/ai/credentials/{providerId}/rotate
 * Rotates the active credential for a provider by overwriting the ciphertext.
 */
const rotateCredentialRoute = createAdminRoute({
    method: 'post',
    path: '/{providerId}/rotate',
    summary: 'Rotate AI provider credential',
    description:
        'Replaces the encrypted key for the active credential of the given provider. ' +
        'The old ciphertext is permanently overwritten. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestParams: { providerId: z.string().min(1) },
    requestBody: AiCredentialRotateInputSchema,
    responseSchema: AiCredentialMutationResultSchema,
    handler: async (c, params, body) => {
        const actor = getActorFromContext(c);
        const ipAddress = getClientIp({ c }) ?? null;
        const providerId = params.providerId as string;
        const parsed = AiCredentialRotateInputSchema.parse(body);

        const result = await rotateAiProviderCredential({
            actor,
            ipAddress,
            providerId,
            newPlaintextKey: parsed.newPlaintextKey
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return { id: result.data.id, providerId: result.data.providerId };
    }
});

/**
 * POST /api/v1/admin/ai/credentials/{providerId}/sync-models
 * Detects the models available to the provider's stored credential (HOS-94).
 *
 * Decrypts the active credential, calls the provider's live list-models
 * endpoint, filters the raw response to chat/text-capable models, and merges
 * it with the curated `KNOWN_PROVIDERS` catalog. The result is annotated by
 * `source` ('detected' | 'curated' | 'both') and is purely informational: it
 * is NEVER persisted here (OQ-3 — ephemeral by design). The operator still
 * confirms which models to enable via the existing `PATCH /{providerId}` route.
 *
 * Action-POST (not GET) because it triggers a live, outbound, side-effecting
 * provider call with a cost/rate-limit footprint and must not be cached.
 */
const syncModelsRoute = createAdminRoute({
    method: 'post',
    path: '/{providerId}/sync-models',
    summary: 'Sync AI provider models',
    description:
        "Decrypts the provider's active credential, calls its live list-models " +
        'endpoint, filters the response to chat/text-capable models, and merges it ' +
        'with the curated KNOWN_PROVIDERS catalog (annotated by source: detected, ' +
        'curated, or both). Ephemeral — does not write metadata.models; confirm the ' +
        'enabled set via PATCH /{providerId}. Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestParams: { providerId: z.string().min(1) },
    responseSchema: AiSyncModelsResultSchema,
    handler: async (_c, params) => {
        const providerId = params.providerId as string;

        const result = await syncAiProviderModels({ providerId });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return result.data;
    }
});

/**
 * PATCH /api/v1/admin/ai/credentials/{providerId}
 * Updates the label and the metadata (models, baseURL) of an existing credential, with
 * its key when the address moves to another server (HOS-4435).
 */
const updateCredentialRoute = createAdminRoute({
    method: 'patch',
    path: '/{providerId}',
    summary: 'Update AI credential metadata',
    description:
        'Updates label and metadata (baseURL, models) for an existing credential. ' +
        'The address must be a public HTTPS one (AI_PROVIDER_URL_NOT_ALLOWED). Moving it ' +
        'to another server requires plaintextKey (AI_KEY_REQUIRED_FOR_NEW_HOST), stored in ' +
        'the same transaction and never returned. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestParams: { providerId: z.string().min(1) },
    requestBody: AiCredentialUpdateInputSchema,
    responseSchema: AiCredentialMutationResultSchema,
    handler: async (c, params, body) => {
        const actor = getActorFromContext(c);
        const ipAddress = getClientIp({ c }) ?? null;
        const providerId = params.providerId as string;
        const parsed = AiCredentialUpdateInputSchema.parse(body);

        const result = await updateCredentialMetadata({
            actor,
            ipAddress,
            providerId,
            label: parsed.label,
            metadata: parsed.metadata,
            plaintextKey: parsed.plaintextKey
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return { id: result.data.id, providerId: result.data.providerId };
    }
});

/**
 * DELETE /api/v1/admin/ai/credentials/{providerId}
 * Soft-deletes the active credential for a provider.
 */
const deleteCredentialRoute = createAdminRoute({
    method: 'delete',
    path: '/{providerId}',
    summary: 'Delete AI provider credential',
    description:
        'Soft-deletes the active credential for the given provider. ' +
        'The row is retained in the database but is no longer active. ' +
        'Requires AI_SETTINGS_MANAGE permission.',
    tags: ['AI Credentials'],
    requiredPermissions: [PermissionEnum.AI_SETTINGS_MANAGE],
    requestParams: { providerId: z.string().min(1) },
    responseSchema: z.object({ providerId: z.string() }),
    handler: async (c, params) => {
        const actor = getActorFromContext(c);
        const ipAddress = getClientIp({ c }) ?? null;
        const providerId = params.providerId as string;

        const result = await deleteAiProviderCredential({ actor, ipAddress, providerId });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return { providerId: result.data.providerId };
    }
});

// ---------------------------------------------------------------------------
// Router assembly
// ---------------------------------------------------------------------------

const app = createRouter();

app.route('/', listCredentialsRoute);
app.route('/', createCredentialRoute);
app.route('/', syncModelsPreflightRoute);
app.route('/', rotateCredentialRoute);
app.route('/', syncModelsRoute);
app.route('/', updateCredentialRoute);
app.route('/', deleteCredentialRoute);

export { app as adminAiCredentialsRoutes };
