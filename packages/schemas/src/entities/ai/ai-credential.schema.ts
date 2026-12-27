import { z } from 'zod';

/**
 * AI provider credential schemas (SPEC-173 T-026).
 *
 * Defines the API-boundary shapes for the credential vault routes. The
 * plaintext key, ciphertext, IV, and GCM auth tag are NEVER included in
 * any response schema — only the masked subset of the DB row is exposed.
 *
 * @module schemas/entities/ai/ai-credential
 */

// ---------------------------------------------------------------------------
// Masked response (list / create / rotate responses)
// ---------------------------------------------------------------------------

/**
 * Masked view of a stored AI provider credential.
 *
 * Sensitive fields (`ciphertext`, `iv`, `authTag`) are EXCLUDED.
 * Only metadata safe to return to an admin is included.
 */
export const AiCredentialMaskedSchema = z.object({
    /** Row primary key (UUID). */
    id: z.string().uuid(),
    /** AI provider identifier (e.g. `openai`, `anthropic`, `stub`). */
    providerId: z.string(),
    /** Optional human-readable label set at creation time. */
    label: z.string().nullable(),
    /** Arbitrary operator metadata blob (no secrets). */
    metadata: z.record(z.string(), z.unknown()).nullable(),
    /** ISO-8601 creation timestamp. */
    createdAt: z.string().datetime({ offset: true }),
    /** ISO-8601 last-updated timestamp. */
    updatedAt: z.string().datetime({ offset: true }),
    /** ISO-8601 soft-delete timestamp, or `null` when active. */
    deletedAt: z.string().datetime({ offset: true }).nullable()
});

/** TypeScript type for the masked credential response. */
export type AiCredentialMasked = z.infer<typeof AiCredentialMaskedSchema>;

// ---------------------------------------------------------------------------
// Provider address (HOS-4435)
// ---------------------------------------------------------------------------

/** `error.details.field` of a refused provider address. */
export const AI_PROVIDER_URL_FIELD = 'metadata.baseURL' as const;

/** `error.reason`: the provider address is not a public HTTPS one. */
export const AI_PROVIDER_URL_NOT_ALLOWED_REASON = 'AI_PROVIDER_URL_NOT_ALLOWED' as const;

/** `error.reason`: the credential moves to another server and its key did not come. */
export const AI_KEY_REQUIRED_FOR_NEW_HOST_REASON = 'AI_KEY_REQUIRED_FOR_NEW_HOST' as const;

/**
 * Address of an AI provider: an http or https URL without a user or a password in
 * it. Only the SHAPE: whether it is a public HTTPS address depends on DNS and on the
 * environment, and the API decides it (`apps/api/src/services/ai-provider-url.ts`).
 */
export const AiProviderBaseUrlSchema = z
    .string()
    .trim()
    .refine(
        (value) => {
            if (!URL.canParse(value)) return false;
            const { protocol, username, password } = new URL(value);
            return (
                (protocol === 'http:' || protocol === 'https:') &&
                username === '' &&
                password === ''
            );
        },
        { message: 'zodError.ai.credential.baseURL.invalid' }
    );

/**
 * Metadata of a credential: free-form, except for the address. An empty address means
 * the provider's own one.
 */
const AiCredentialMetadataInputSchema = z
    .object({ baseURL: z.union([z.literal(''), AiProviderBaseUrlSchema]).optional() })
    .catchall(z.unknown());

// ---------------------------------------------------------------------------
// Create input
// ---------------------------------------------------------------------------

/**
 * Input body for `POST /api/v1/admin/ai/credentials`.
 *
 * `plaintextKey` is consumed server-side for encryption and NEVER returned.
 */
export const AiCredentialCreateInputSchema = z
    .object({
        /** AI provider identifier. */
        providerId: z.string().min(1),
        /** The raw API key to encrypt. Consumed server-side — never returned. */
        plaintextKey: z.string().min(1),
        /** Optional operator label (e.g. "Production OpenAI key"). */
        label: z.string().optional(),
        /** Optional arbitrary metadata (e.g. expiry date, key tier). */
        metadata: AiCredentialMetadataInputSchema.optional()
    })
    .strict();

/** TypeScript type for the credential create input. */
export type AiCredentialCreateInput = z.infer<typeof AiCredentialCreateInputSchema>;

// ---------------------------------------------------------------------------
// Rotate input
// ---------------------------------------------------------------------------

/**
 * Input body for `POST /api/v1/admin/ai/credentials/{providerId}/rotate`.
 */
export const AiCredentialRotateInputSchema = z
    .object({
        /** The new raw API key to encrypt. Consumed server-side — never returned. */
        newPlaintextKey: z.string().min(1)
    })
    .strict();

/** TypeScript type for the credential rotate input. */
export type AiCredentialRotateInput = z.infer<typeof AiCredentialRotateInputSchema>;

// ---------------------------------------------------------------------------
// Update input
// ---------------------------------------------------------------------------

/**
 * Input body for `PATCH /api/v1/admin/ai/credentials/{providerId}`.
 *
 * Updates the label and the metadata (models, baseURL). `plaintextKey` is required
 * only when the address moves to another server (HOS-4435); it is encrypted and
 * stored together with it, and NEVER returned.
 */
export const AiCredentialUpdateInputSchema = z
    .object({
        /** Optional human-readable label. */
        label: z.string().optional(),
        /** Optional arbitrary metadata (e.g. baseURL, models). */
        metadata: AiCredentialMetadataInputSchema.optional(),
        /** The raw API key, when the address moves to another server. */
        plaintextKey: z.string().min(1).optional()
    })
    .strict();

/** TypeScript type for the credential update input. */
export type AiCredentialUpdateInput = z.infer<typeof AiCredentialUpdateInputSchema>;

// ---------------------------------------------------------------------------
// Mutation result (create / rotate / update responses)
// ---------------------------------------------------------------------------

/**
 * Slim response returned by create, rotate, and update operations.
 * Confirms the operation succeeded without leaking any secret material.
 */
export const AiCredentialMutationResultSchema = z.object({
    /** UUID of the credential row. */
    id: z.string().uuid(),
    /** AI provider identifier. */
    providerId: z.string()
});

/** TypeScript type for the credential mutation result. */
export type AiCredentialMutationResult = z.infer<typeof AiCredentialMutationResultSchema>;
