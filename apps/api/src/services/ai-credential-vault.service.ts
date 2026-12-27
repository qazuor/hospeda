/**
 * AI Credential Vault Service (SPEC-173 T-022).
 *
 * Manages AI provider API keys in the credential vault: create, rotate, delete,
 * and decrypt. Each mutation writes one encrypted row in `ai_provider_credentials`
 * and one append-only audit row in `ai_credential_audit`, both in a single
 * database transaction.
 *
 * ## Design decisions (owner-approved 2026-06-04)
 *
 * - Plain module in `apps/api/src/services/` — does NOT extend `BaseService`.
 *   No other `apps/api` service does; matches the style of `ai-cost-alert.service.ts`
 *   and `billing-usage.service.ts`.
 * - Returns `ServiceOutput<T>` from `@repo/service-core` for shape consistency
 *   with the rest of the API surface.
 * - Rotation = UPDATE IN-PLACE (overwrite ciphertext/iv/authTag on the same row,
 *   bump `updatedAt`) + audit `'rotated'`. The old ciphertext is overwritten and
 *   is not left decryptable.
 * - No permission check here — the route guard in T-026 enforces
 *   `AI_SETTINGS_MANAGE`; the service receives `actor` only for `actorId` in the
 *   audit row.
 * - ONE active credential per `providerId` (`deletedAt IS NULL`). `create` fails
 *   with `VALIDATION_ERROR` when an active credential already exists for that
 *   `providerId`; the caller must rotate instead.
 * - Never log plaintext keys or ciphertext at info/warn/error level (§5.5).
 *
 * ## Auto-sync on create/rotate (HOS-94 T-010, OQ-2 — FAIL-OPEN, key validation only)
 *
 * After a credential is successfully created or rotated, this service fires
 * `syncAiProviderModels` (`ai-sync-models.service.ts`, HOS-94 T-008) purely to
 * validate the key against the live provider — see
 * {@link autoSyncModelsAfterCredentialChange}. A bad key, a down provider, or
 * a rate limit surfaces as a single `apiLogger.warn`; nothing else happens.
 *
 * **`metadata.models` is never written by this path** (owner decision,
 * 2026-07-06, superseding the original T-010 pre-population behavior): the
 * operator chooses which detected/curated models to enable manually in the
 * admin UI, via the existing `updateCredentialMetadata` route. Auto-sync's
 * detected model list is intentionally discarded here.
 *
 * This is a **hard requirement from the owner (OQ-2): the auto-sync path MUST
 * be fail-open.** Any error from `syncAiProviderModels` — a rejected promise
 * or a resolved `{ error }` — is swallowed into a single `apiLogger.warn` call
 * and NEVER propagates. It runs strictly AFTER the credential's own
 * transaction has already committed, so the create/rotate result returned to
 * the caller is always identical to what it would be without this feature.
 *
 * @module services/ai-credential-vault
 */

import { aiCredentialAudit, aiProviderCredentials, getDb, withTransaction } from '@repo/db';
import type { AiCredentialMasked } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError, type ServiceOutput } from '@repo/service-core';
import { and, eq, isNull } from 'drizzle-orm';
import { decryptSecret, encryptSecret } from '../utils/ai-vault.js';
import { env } from '../utils/env.js';
import { apiLogger } from '../utils/logger.js';
import {
    assertAiProviderUrl,
    assertKeyForNewAiProviderHost,
    readAiProviderUrl
} from './ai-provider-url.js';
import { syncAiProviderModels } from './ai-sync-models.service.js';

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

/**
 * Input for listing AI provider credentials (masked — no secrets).
 */
export interface ListAiProviderCredentialsInput {
    /** When `true`, soft-deleted rows are included in the result. Default `false`. */
    readonly includeDeleted?: boolean;
}

/**
 * Input for creating a new AI provider credential.
 */
export interface CreateAiProviderCredentialInput {
    /** Actor performing the action (used for audit `actorId`). */
    readonly actor: Actor;
    /** IP address of the request, for audit trail (null when unavailable). */
    readonly ipAddress: string | null;
    /** AI provider identifier (e.g. `openai`, `anthropic`, `stub`). */
    readonly providerId: string;
    /** Plaintext API key to encrypt and store. NEVER logged. */
    readonly plaintextKey: string;
    /** Optional human-readable label for the key. */
    readonly label?: string;
    /** Optional arbitrary metadata blob. */
    readonly metadata?: Record<string, unknown>;
}

/**
 * Input for rotating an existing AI provider credential.
 */
export interface RotateAiProviderCredentialInput {
    /** Actor performing the action. */
    readonly actor: Actor;
    /** IP address of the request. */
    readonly ipAddress: string | null;
    /** AI provider identifier whose active credential to rotate. */
    readonly providerId: string;
    /** New plaintext API key. NEVER logged. */
    readonly newPlaintextKey: string;
}

/**
 * Input for updating an existing AI provider credential's metadata.
 */
export interface UpdateAiProviderCredentialInput {
    /** Actor performing the action. */
    readonly actor: Actor;
    /** IP address of the request. */
    readonly ipAddress: string | null;
    /** AI provider identifier whose active credential to update. */
    readonly providerId: string;
    /** Optional new label. */
    readonly label?: string;
    /** Optional new metadata blob. */
    readonly metadata?: Record<string, unknown>;
    /** The API key, required when the address moves to another server. NEVER logged. */
    readonly plaintextKey?: string;
}

/**
 * Input for soft-deleting an AI provider credential.
 */
export interface DeleteAiProviderCredentialInput {
    /** Actor performing the action. */
    readonly actor: Actor;
    /** IP address of the request. */
    readonly ipAddress: string | null;
    /** AI provider identifier whose active credential to delete. */
    readonly providerId: string;
}

/**
 * Input for reading and decrypting an active AI provider credential.
 * No actor — read path has no audit; used by the engine wiring (T-019).
 */
export interface GetDecryptedAiProviderCredentialInput {
    /** AI provider identifier to look up. */
    readonly providerId: string;
}

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

/**
 * Returned by `createAiProviderCredential` and `rotateAiProviderCredential`.
 */
export interface CredentialMutationResult {
    readonly id: string;
    readonly providerId: string;
}

/**
 * Returned by `deleteAiProviderCredential`.
 */
export interface CredentialDeleteResult {
    readonly providerId: string;
}

/**
 * Returned by `getDecryptedAiProviderCredential`.
 */
export interface DecryptedCredentialResult {
    readonly providerId: string;
    /** Plaintext API key. MUST NOT be logged. */
    readonly plaintextKey: string;
    /**
     * The metadata of the SAME row as the key. Whoever sends the key takes the address
     * from here: reading it apart could pair one credential's key with the address of
     * another, if the row changes in between (HOS-4435).
     */
    readonly metadata: Record<string, unknown> | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Builds the standard error output shape.
 *
 * @param code - `ServiceErrorCode` for this error.
 * @param message - Human-readable error message.
 * @returns Failure `ServiceOutput<never>`.
 */
function errorOutput<T>(code: ServiceErrorCode, message: string): ServiceOutput<T> {
    return { error: { code, message } };
}

/**
 * Turns a refusal into a failure output, keeping the reason and the field the client
 * reads.
 */
function refusalOutput<T>(error: ServiceError): ServiceOutput<T> {
    const { code, message, details, reason } = error;
    return { error: { code, message, details, reason } };
}

/**
 * Runs the HOS-94 auto-sync after a credential create/rotate, purely to
 * validate the key against the live provider.
 *
 * **FAIL-OPEN CONTRACT (OQ-2, hard requirement)**: this function NEVER
 * throws and its return value is deliberately `void` — the caller does not
 * (and must not) branch on its outcome. Any failure from
 * `syncAiProviderModels` — a rejected promise or a resolved `{ error }`
 * (bad key, provider down, rate limit) — is caught here and logged as a
 * single `apiLogger.warn`. It always runs AFTER the credential's own
 * transaction has already committed, so nothing it does can undo or block
 * that save.
 *
 * **Does NOT write `metadata.models`** (owner decision, 2026-07-06): the
 * detected model list from a successful sync is deliberately discarded — the
 * operator enables models manually via `updateCredentialMetadata`. This
 * function's only effect on success is validating that the stored key is
 * live; it performs no further DB write.
 *
 * @param input - The providerId whose credential just changed.
 */
async function autoSyncModelsAfterCredentialChange(input: {
    readonly providerId: string;
}): Promise<void> {
    const { providerId } = input;

    try {
        const syncResult = await syncAiProviderModels({ providerId });

        if (syncResult.data === undefined) {
            apiLogger.warn(
                { providerId, code: syncResult.error?.code, message: syncResult.error?.message },
                'ai-credential-vault: auto-sync after credential change failed (fail-open — credential save unaffected)'
            );
        }
    } catch (error) {
        apiLogger.warn(
            {
                providerId,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: auto-sync after credential change threw (fail-open — credential save unaffected)'
        );
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Lists AI provider credentials, returning only the masked (non-secret) subset.
 *
 * The fields `ciphertext`, `iv`, and `authTag` are NEVER included in the result.
 * Only metadata safe to surface in the admin UI is returned.
 *
 * @param input - `{ includeDeleted?: boolean }` — defaults to active rows only.
 * @returns `ServiceOutput` with `{ items, total }` on success.
 *
 * @example
 * ```ts
 * const result = await listAiProviderCredentials({ includeDeleted: false });
 * if (result.data) {
 *   console.log(result.data.total);
 * }
 * ```
 */
export async function listAiProviderCredentials(
    input: ListAiProviderCredentialsInput
): Promise<ServiceOutput<{ items: AiCredentialMasked[]; total: number }>> {
    const { includeDeleted = false } = input;

    try {
        const db = getDb();

        const condition = includeDeleted ? undefined : isNull(aiProviderCredentials.deletedAt);

        // Select only masked fields — NEVER ciphertext, iv, or authTag.
        const rows = condition
            ? await db
                  .select({
                      id: aiProviderCredentials.id,
                      providerId: aiProviderCredentials.providerId,
                      label: aiProviderCredentials.label,
                      metadata: aiProviderCredentials.metadata,
                      createdAt: aiProviderCredentials.createdAt,
                      updatedAt: aiProviderCredentials.updatedAt,
                      deletedAt: aiProviderCredentials.deletedAt
                  })
                  .from(aiProviderCredentials)
                  .where(condition)
            : await db
                  .select({
                      id: aiProviderCredentials.id,
                      providerId: aiProviderCredentials.providerId,
                      label: aiProviderCredentials.label,
                      metadata: aiProviderCredentials.metadata,
                      createdAt: aiProviderCredentials.createdAt,
                      updatedAt: aiProviderCredentials.updatedAt,
                      deletedAt: aiProviderCredentials.deletedAt
                  })
                  .from(aiProviderCredentials);

        // Serialize Date → ISO string to match AiCredentialMaskedSchema.
        const items: AiCredentialMasked[] = rows.map((row) => ({
            id: row.id,
            providerId: row.providerId,
            label: row.label ?? null,
            metadata: row.metadata ?? null,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null
        }));

        return { data: { items, total: items.length } };
    } catch (error) {
        apiLogger.error(
            { error: error instanceof Error ? error.message : String(error) },
            'ai-credential-vault: unexpected error in listAiProviderCredentials'
        );
        return errorOutput<{ items: AiCredentialMasked[]; total: number }>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while listing credentials'
        );
    }
}

/**
 * Creates a new encrypted AI provider credential.
 *
 * Encrypts `plaintextKey` with AES-256-GCM and persists the ciphertext, IV, and
 * auth tag to `ai_provider_credentials`. An audit row (`action: 'created'`) is
 * inserted atomically in the same transaction.
 *
 * Fails with `VALIDATION_ERROR` when an active credential already exists for
 * `providerId` — call `rotateAiProviderCredential` instead.
 *
 * @param input - Create input including actor, providerId, and plaintextKey.
 * @returns `ServiceOutput` with `{ id, providerId }` on success.
 *
 * @example
 * ```ts
 * const result = await createAiProviderCredential({
 *   actor,
 *   ipAddress: '127.0.0.1',
 *   providerId: 'openai',
 *   plaintextKey: 'sk-...',
 *   label: 'Production OpenAI key',
 * });
 * if (result.data) {
 *   console.log(result.data.id);
 * }
 * ```
 */
export async function createAiProviderCredential(
    input: CreateAiProviderCredentialInput
): Promise<ServiceOutput<CredentialMutationResult>> {
    const { actor, ipAddress, providerId, plaintextKey, label, metadata } = input;

    try {
        const baseURL = readAiProviderUrl({ metadata });
        if (baseURL !== null) {
            await assertAiProviderUrl({ url: baseURL, nodeEnv: env.NODE_ENV });
        }

        const db = getDb();

        // 1. Check: no active credential for this providerId.
        const existing = await db
            .select({ id: aiProviderCredentials.id })
            .from(aiProviderCredentials)
            .where(
                and(
                    eq(aiProviderCredentials.providerId, providerId),
                    isNull(aiProviderCredentials.deletedAt)
                )
            )
            .limit(1);

        if (existing.length > 0) {
            return errorOutput<CredentialMutationResult>(
                ServiceErrorCode.VALIDATION_ERROR,
                `An active credential already exists for provider '${providerId}'. Use rotate instead.`
            );
        }

        // 2. Encrypt. Never log the plaintext or ciphertext at info level.
        const { ciphertext, iv, authTag } = encryptSecret({ plaintext: plaintextKey });

        // 3. Transactional insert: credential + audit.
        let createdId: string | undefined;

        await withTransaction(async (tx) => {
            const [inserted] = await tx
                .insert(aiProviderCredentials)
                .values({
                    providerId,
                    ciphertext,
                    iv,
                    authTag,
                    ...(label === undefined ? {} : { label }),
                    ...(metadata === undefined ? {} : { metadata })
                })
                .returning({ id: aiProviderCredentials.id });

            createdId = inserted?.id;

            await tx.insert(aiCredentialAudit).values({
                actorId: actor.id,
                action: 'created',
                providerId,
                ipAddress: ipAddress ?? null
            });
        });

        if (createdId === undefined) {
            return errorOutput<CredentialMutationResult>(
                ServiceErrorCode.INTERNAL_ERROR,
                'Credential insert did not return an ID'
            );
        }

        apiLogger.info(
            { providerId, credentialId: createdId, actorId: actor.id },
            'ai-credential-vault: credential created'
        );

        // HOS-94 T-010 (OQ-2): auto-sync to validate the key against the live
        // provider now that the credential is saved. FAIL-OPEN — see
        // autoSyncModelsAfterCredentialChange; this call cannot throw and
        // never changes the result below, and does NOT write metadata.models.
        await autoSyncModelsAfterCredentialChange({ providerId });

        return { data: { id: createdId, providerId } };
    } catch (error) {
        if (error instanceof ServiceError) return refusalOutput(error);
        // Race-safe duplicate guard: if two concurrent requests slip past the
        // SELECT check above simultaneously, the DB enforces uniqueness via the
        // partial unique index on (provider_id WHERE deleted_at IS NULL).
        // Postgres signals this as error code 23505 (unique_violation).
        // Map it to the same VALIDATION_ERROR the SELECT check returns so the
        // caller receives a consistent response regardless of the race outcome.
        const pgCode =
            error !== null &&
            typeof error === 'object' &&
            'code' in error &&
            typeof (error as { code: unknown }).code === 'string'
                ? (error as { code: string }).code
                : undefined;
        if (pgCode === '23505') {
            return errorOutput<CredentialMutationResult>(
                ServiceErrorCode.VALIDATION_ERROR,
                `An active credential already exists for provider '${providerId}'. Use rotate instead.`
            );
        }
        apiLogger.error(
            {
                providerId,
                actorId: actor.id,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: unexpected error in createAiProviderCredential'
        );
        return errorOutput<CredentialMutationResult>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while creating credential'
        );
    }
}

/**
 * Rotates the active AI provider credential by overwriting its ciphertext in-place.
 *
 * Encrypts `newPlaintextKey`, overwrites `ciphertext`, `iv`, and `authTag` on the
 * existing row (and bumps `updatedAt`), then inserts an audit row
 * (`action: 'rotated'`) — all in one transaction. The previous ciphertext is
 * permanently overwritten and not recoverable.
 *
 * Fails with `NOT_FOUND` when no active credential exists for `providerId`.
 *
 * @param input - Rotate input including actor, providerId, and newPlaintextKey.
 * @returns `ServiceOutput` with `{ id, providerId }` on success.
 */
export async function rotateAiProviderCredential(
    input: RotateAiProviderCredentialInput
): Promise<ServiceOutput<CredentialMutationResult>> {
    const { actor, ipAddress, providerId, newPlaintextKey } = input;

    try {
        const db = getDb();

        // 1. Find the active credential.
        const active = await db
            .select({ id: aiProviderCredentials.id, metadata: aiProviderCredentials.metadata })
            .from(aiProviderCredentials)
            .where(
                and(
                    eq(aiProviderCredentials.providerId, providerId),
                    isNull(aiProviderCredentials.deletedAt)
                )
            )
            .limit(1);

        if (active.length === 0) {
            return errorOutput<CredentialMutationResult>(
                ServiceErrorCode.NOT_FOUND,
                `No active credential found for provider '${providerId}'`
            );
        }

        const credentialId = active[0]?.id;
        if (credentialId === undefined) {
            return errorOutput<CredentialMutationResult>(
                ServiceErrorCode.INTERNAL_ERROR,
                'Active credential row did not return an ID'
            );
        }

        // 2. The new key would travel to the stored address, which may predate the rule.
        const baseURL = readAiProviderUrl({ metadata: active[0]?.metadata });
        if (baseURL !== null) {
            await assertAiProviderUrl({ url: baseURL, nodeEnv: env.NODE_ENV });
        }

        // 3. Encrypt new key.
        const { ciphertext, iv, authTag } = encryptSecret({ plaintext: newPlaintextKey });

        // 4. Transactional update: overwrite ciphertext + audit. The row is read again
        //    under a lock: a key typed for one server must not land on a credential that
        //    was moved to another one in the meantime.
        await withTransaction(async (tx) => {
            const [locked] = await tx
                .select({ metadata: aiProviderCredentials.metadata })
                .from(aiProviderCredentials)
                .where(
                    and(
                        eq(aiProviderCredentials.id, credentialId),
                        isNull(aiProviderCredentials.deletedAt)
                    )
                )
                .limit(1)
                .for('update');
            if (locked === undefined) {
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    `No active credential found for provider '${providerId}'`
                );
            }
            assertKeyForNewAiProviderHost({
                providerId,
                storedUrl: baseURL,
                nextUrl: readAiProviderUrl({ metadata: locked.metadata }),
                hasKey: false
            });

            await tx
                .update(aiProviderCredentials)
                .set({
                    ciphertext,
                    iv,
                    authTag,
                    updatedAt: new Date()
                })
                .where(eq(aiProviderCredentials.id, credentialId));

            await tx.insert(aiCredentialAudit).values({
                actorId: actor.id,
                action: 'rotated',
                providerId,
                ipAddress: ipAddress ?? null
            });
        });

        apiLogger.info(
            { providerId, credentialId, actorId: actor.id },
            'ai-credential-vault: credential rotated'
        );

        // HOS-94 T-010 (OQ-2): auto-sync to validate the rotated key against
        // the live provider now that it is saved. FAIL-OPEN — see
        // autoSyncModelsAfterCredentialChange; this call cannot throw and
        // never changes the result below, and does NOT write metadata.models.
        await autoSyncModelsAfterCredentialChange({ providerId });

        return { data: { id: credentialId, providerId } };
    } catch (error) {
        if (error instanceof ServiceError) return refusalOutput(error);
        apiLogger.error(
            {
                providerId,
                actorId: actor.id,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: unexpected error in rotateAiProviderCredential'
        );
        return errorOutput<CredentialMutationResult>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while rotating credential'
        );
    }
}

/**
 * Updates the label and the metadata (models, baseURL) of an active credential.
 *
 * The address is judged before anything is written ({@link assertAiProviderUrl}). If
 * it moves to another server, `plaintextKey` has to come too: the stored key is never
 * handed to a server it was not typed for (HOS-4435). A key that comes is stored in
 * the same transaction as the address, with its own `'rotated'` audit row next to the
 * `'updated'` one.
 *
 * The stored address is read under a row lock, inside the transaction that writes, so
 * two simultaneous edits cannot pair the address of one with the key of the other.
 *
 * Fails with `NOT_FOUND` when no active credential exists for `providerId`, and with
 * `VALIDATION_ERROR` (reasons `AI_PROVIDER_URL_NOT_ALLOWED`,
 * `AI_KEY_REQUIRED_FOR_NEW_HOST`) without writing anything.
 *
 * @param input - Update input including actor, providerId, and optional
 *   label/metadata/plaintextKey.
 * @returns `ServiceOutput` with `{ id, providerId }` on success.
 */
export async function updateCredentialMetadata(
    input: UpdateAiProviderCredentialInput
): Promise<ServiceOutput<CredentialMutationResult>> {
    const { actor, ipAddress, providerId, label, metadata, plaintextKey } = input;

    try {
        const activeCredential = and(
            eq(aiProviderCredentials.providerId, providerId),
            isNull(aiProviderCredentials.deletedAt)
        );
        const notFound = () =>
            new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                `No active credential found for provider '${providerId}'`
            );

        // 1. Existence before any other rule, and before resolving DNS.
        const active = await getDb()
            .select({ id: aiProviderCredentials.id, metadata: aiProviderCredentials.metadata })
            .from(aiProviderCredentials)
            .where(activeCredential)
            .limit(1);
        if (active.length === 0) throw notFound();

        // 2. The address, outside the transaction: it resolves DNS. A new key without a
        //    new address would travel to the stored one, so that one is checked then.
        const nextUrl = readAiProviderUrl({ metadata });
        const usedUrl =
            metadata === undefined && plaintextKey !== undefined
                ? readAiProviderUrl({ metadata: active[0]?.metadata })
                : nextUrl;
        if (usedUrl !== null) {
            await assertAiProviderUrl({ url: usedUrl, nodeEnv: env.NODE_ENV });
        }

        const auditRow = { actorId: actor.id, providerId, ipAddress: ipAddress ?? null };

        // 3. Lock, compare the server, write metadata (+ key) and audit.
        const credentialId = await withTransaction(async (tx) => {
            const [stored] = await tx
                .select({ id: aiProviderCredentials.id, metadata: aiProviderCredentials.metadata })
                .from(aiProviderCredentials)
                .where(activeCredential)
                .limit(1)
                .for('update');
            if (stored === undefined) throw notFound();

            if (metadata === undefined && plaintextKey !== undefined) {
                // The key was typed for the address read in step 1, not for a newer one.
                assertKeyForNewAiProviderHost({
                    providerId,
                    storedUrl: usedUrl,
                    nextUrl: readAiProviderUrl({ metadata: stored.metadata }),
                    hasKey: false
                });
            }
            if (metadata !== undefined) {
                assertKeyForNewAiProviderHost({
                    providerId,
                    storedUrl: readAiProviderUrl({ metadata: stored.metadata }),
                    nextUrl,
                    hasKey: plaintextKey !== undefined
                });
            }

            await tx
                .update(aiProviderCredentials)
                .set({
                    updatedAt: new Date(),
                    ...(label === undefined ? {} : { label }),
                    ...(metadata === undefined ? {} : { metadata }),
                    // ciphertext, iv and authTag, never the plaintext.
                    ...(plaintextKey === undefined
                        ? {}
                        : encryptSecret({ plaintext: plaintextKey }))
                })
                .where(eq(aiProviderCredentials.id, stored.id));

            await tx.insert(aiCredentialAudit).values({ ...auditRow, action: 'updated' });
            if (plaintextKey !== undefined) {
                await tx.insert(aiCredentialAudit).values({ ...auditRow, action: 'rotated' });
            }
            return stored.id;
        });

        apiLogger.info(
            {
                providerId,
                credentialId,
                actorId: actor.id,
                keyReplaced: plaintextKey !== undefined
            },
            'ai-credential-vault: credential metadata updated'
        );

        return { data: { id: credentialId, providerId } };
    } catch (error) {
        if (error instanceof ServiceError) return refusalOutput(error);
        apiLogger.error(
            {
                providerId,
                actorId: actor.id,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: unexpected error in updateCredentialMetadata'
        );
        return errorOutput<CredentialMutationResult>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while updating credential metadata'
        );
    }
}

/**
 * Soft-deletes the active AI provider credential for a provider.
 *
 * Sets `deletedAt` and `deletedById` on the credential row and inserts an audit
 * row (`action: 'deleted'`) in one transaction. The row remains in the database
 * but is no longer active.
 *
 * Fails with `NOT_FOUND` when no active credential exists for `providerId`.
 *
 * @param input - Delete input including actor, providerId, and ipAddress.
 * @returns `ServiceOutput` with `{ providerId }` on success.
 */
export async function deleteAiProviderCredential(
    input: DeleteAiProviderCredentialInput
): Promise<ServiceOutput<CredentialDeleteResult>> {
    const { actor, ipAddress, providerId } = input;

    try {
        const db = getDb();

        // 1. Find the active credential.
        const active = await db
            .select({ id: aiProviderCredentials.id })
            .from(aiProviderCredentials)
            .where(
                and(
                    eq(aiProviderCredentials.providerId, providerId),
                    isNull(aiProviderCredentials.deletedAt)
                )
            )
            .limit(1);

        if (active.length === 0) {
            return errorOutput<CredentialDeleteResult>(
                ServiceErrorCode.NOT_FOUND,
                `No active credential found for provider '${providerId}'`
            );
        }

        const credentialId = active[0]?.id;
        if (credentialId === undefined) {
            return errorOutput<CredentialDeleteResult>(
                ServiceErrorCode.INTERNAL_ERROR,
                'Active credential row did not return an ID'
            );
        }

        const now = new Date();

        // 2. Transactional soft-delete + audit.
        await withTransaction(async (tx) => {
            await tx
                .update(aiProviderCredentials)
                .set({
                    deletedAt: now,
                    deletedById: actor.id,
                    updatedAt: now
                })
                .where(eq(aiProviderCredentials.id, credentialId));

            await tx.insert(aiCredentialAudit).values({
                actorId: actor.id,
                action: 'deleted',
                providerId,
                ipAddress: ipAddress ?? null
            });
        });

        apiLogger.info(
            { providerId, credentialId, actorId: actor.id },
            'ai-credential-vault: credential deleted'
        );

        return { data: { providerId } };
    } catch (error) {
        apiLogger.error(
            {
                providerId,
                actorId: actor.id,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: unexpected error in deleteAiProviderCredential'
        );
        return errorOutput<CredentialDeleteResult>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while deleting credential'
        );
    }
}

/**
 * Reads and decrypts the active AI provider credential for `providerId`.
 *
 * Read-only path — no audit row is written. Used by the AI engine wiring (T-019)
 * to supply the plaintext key at call time.
 *
 * **SECURITY**: The returned `plaintextKey` MUST NOT be logged anywhere in the
 * call stack. This function itself never logs the plaintext.
 *
 * Fails with `NOT_FOUND` when no active credential exists for `providerId`.
 *
 * @param input - Object containing the `providerId` to look up.
 * @returns `ServiceOutput` with `{ providerId, plaintextKey, metadata }` on success.
 *
 * @example
 * ```ts
 * const result = await getDecryptedAiProviderCredential({ providerId: 'openai' });
 * if (result.data) {
 *   // Use result.data.plaintextKey — NEVER log it.
 * }
 * ```
 */
export async function getDecryptedAiProviderCredential(
    input: GetDecryptedAiProviderCredentialInput
): Promise<ServiceOutput<DecryptedCredentialResult>> {
    const { providerId } = input;

    try {
        const db = getDb();

        const rows = await db
            .select({
                ciphertext: aiProviderCredentials.ciphertext,
                iv: aiProviderCredentials.iv,
                authTag: aiProviderCredentials.authTag,
                metadata: aiProviderCredentials.metadata
            })
            .from(aiProviderCredentials)
            .where(
                and(
                    eq(aiProviderCredentials.providerId, providerId),
                    isNull(aiProviderCredentials.deletedAt)
                )
            )
            .limit(1);

        if (rows.length === 0) {
            return errorOutput<DecryptedCredentialResult>(
                ServiceErrorCode.NOT_FOUND,
                `No active credential found for provider '${providerId}'`
            );
        }

        const row = rows[0];
        if (row === undefined) {
            return errorOutput<DecryptedCredentialResult>(
                ServiceErrorCode.NOT_FOUND,
                `No active credential found for provider '${providerId}'`
            );
        }

        const { plaintext } = decryptSecret({
            ciphertext: row.ciphertext,
            iv: row.iv,
            authTag: row.authTag
        });

        // Log only the providerId — NEVER log the plaintext key.
        apiLogger.debug({ providerId }, 'ai-credential-vault: credential decrypted for engine');

        return {
            data: { providerId, plaintextKey: plaintext, metadata: row.metadata ?? null }
        };
    } catch (error) {
        apiLogger.error(
            {
                providerId,
                error: error instanceof Error ? error.message : String(error)
            },
            'ai-credential-vault: unexpected error in getDecryptedAiProviderCredential'
        );
        return errorOutput<DecryptedCredentialResult>(
            ServiceErrorCode.INTERNAL_ERROR,
            'Unexpected error while decrypting credential'
        );
    }
}
