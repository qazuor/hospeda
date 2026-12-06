import { z } from 'zod';
import { IntegrationEventEnvelopeSchema } from './integration-event-envelope.schema.js';
import {
    IntegrationClientScopeSchema,
    IntegrationEventTypeSchema
} from './integration-event-types.js';

/**
 * Admin DTOs of outbound integration clients and the machine feed (HOS-2780 spec
 * 7.7, 7.9, 8.3). The stored API key hash and the encrypted signing secret never
 * appear in any of these shapes: the plaintext key and secret appear only in
 * {@link IntegrationClientRevealSchema}, returned once on creation or rotation.
 */

/** Default grace period of a key or secret rotation, in hours (spec 7.7). */
export const INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS = 24;

/** Longest grace period of a key or secret rotation, in hours (7 days, spec 7.7). */
export const INTEGRATION_ROTATION_MAX_GRACE_HOURS = 7 * 24;

/** Largest page of the machine feed (contract v1: `limit=<1..500>`). */
export const INTEGRATION_FEED_MAX_LIMIT = 500;

/** Page size of the machine feed when `limit` is absent (contract v1). */
export const INTEGRATION_FEED_DEFAULT_LIMIT = 200;

/** Client slug: lowercase kebab-case, the identifier an operator types. */
export const IntegrationClientSlugSchema = z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case');

/** Human name of a client. */
export const IntegrationClientNameSchema = z.string().trim().min(1).max(120);

/**
 * A webhook URL as typed by the admin. Only the URL shape is checked here; the
 * `https` and public-address rules depend on the environment and are enforced by
 * the service (spec 7.6, AC-13).
 */
export const IntegrationWebhookUrlSchema = z.string().trim().url().max(2048);

/** Subscribed event types: no duplicates. */
const IntegrationClientEventTypesSchema = z
    .array(IntegrationEventTypeSchema)
    .refine((types) => new Set(types).size === types.length, 'event types must be unique');

/** Granted scopes: no duplicates. */
const IntegrationClientScopesSchema = z
    .array(IntegrationClientScopeSchema)
    .refine((scopes) => new Set(scopes).size === scopes.length, 'scopes must be unique');

/**
 * A client as the admin sees it. `hasPreviousApiKey` / `hasPreviousSigningSecret`
 * say whether a rotation grace period is running; their expiry is shown, never the
 * values.
 */
export const IntegrationClientSchema = z
    .object({
        id: z.string().uuid(),
        slug: IntegrationClientSlugSchema,
        name: z.string(),
        active: z.boolean(),
        webhookUrl: z.string().nullable(),
        eventTypes: z.array(IntegrationEventTypeSchema),
        scopes: z.array(IntegrationClientScopeSchema),
        previousApiKeyExpiresAt: z.date().nullable(),
        previousSigningSecretExpiresAt: z.date().nullable(),
        createdAt: z.date(),
        updatedAt: z.date()
    })
    .strict();

/** An integration client (admin view). */
export type IntegrationClient = z.infer<typeof IntegrationClientSchema>;

/** Body of `POST /api/v1/admin/integrations/clients`. */
export const CreateIntegrationClientInputSchema = z
    .object({
        slug: IntegrationClientSlugSchema,
        name: IntegrationClientNameSchema,
        /** Push target; null or absent for a pull-only client. */
        webhookUrl: IntegrationWebhookUrlSchema.nullable().optional(),
        eventTypes: IntegrationClientEventTypesSchema,
        scopes: IntegrationClientScopesSchema,
        active: z.boolean().optional()
    })
    .strict();

/** Input of the create operation. */
export type CreateIntegrationClientInput = z.infer<typeof CreateIntegrationClientInputSchema>;

/**
 * Body of `PATCH /api/v1/admin/integrations/clients/:id` (spec 7.9: name, url,
 * types, active). At least one field.
 */
export const UpdateIntegrationClientInputSchema = z
    .object({
        name: IntegrationClientNameSchema.optional(),
        webhookUrl: IntegrationWebhookUrlSchema.nullable().optional(),
        eventTypes: IntegrationClientEventTypesSchema.optional(),
        active: z.boolean().optional()
    })
    .strict()
    .refine((input) => Object.values(input).some((value) => value !== undefined), {
        message: 'at least one field must be given'
    });

/** Input of the update operation. */
export type UpdateIntegrationClientInput = z.infer<typeof UpdateIntegrationClientInputSchema>;

/**
 * Body of the rotate-key and rotate-secret routes. `graceHours` is how long the
 * previous key keeps authenticating, or the previous secret keeps double-signing:
 * default 24, at most 168 (7 days). `0` revokes the previous value at once.
 */
export const RotateIntegrationClientCredentialInputSchema = z
    .object({
        graceHours: z
            .number()
            .int()
            .min(0)
            .max(INTEGRATION_ROTATION_MAX_GRACE_HOURS)
            .default(INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS)
    })
    .strict();

/** Input of a rotation. */
export type RotateIntegrationClientCredentialInput = z.infer<
    typeof RotateIntegrationClientCredentialInputSchema
>;

/**
 * The one-time reveal of a creation or rotation: the client plus the plaintext
 * value(s) just generated. Neither value can be read again afterwards.
 */
export const IntegrationClientRevealSchema = z
    .object({
        client: IntegrationClientSchema,
        apiKey: z.string().optional(),
        signingSecret: z.string().optional()
    })
    .strict();

/** A one-time reveal. */
export type IntegrationClientReveal = z.infer<typeof IntegrationClientRevealSchema>;

/** Query of `GET /api/v1/integrations/events` (contract v1, "Feed (pull)"). */
export const IntegrationFeedQuerySchema = z
    .object({
        after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
        limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(INTEGRATION_FEED_MAX_LIMIT)
            .default(INTEGRATION_FEED_DEFAULT_LIMIT)
    })
    .strict();

/** Parsed feed query. */
export type IntegrationFeedQuery = z.infer<typeof IntegrationFeedQuerySchema>;

/**
 * Body of `GET /api/v1/integrations/events` (contract v1). `nextAfter` is the
 * `seq` of the last event served, or the `after` received when the page is empty.
 */
export const IntegrationFeedResponseSchema = z
    .object({
        events: z.array(IntegrationEventEnvelopeSchema),
        nextAfter: z.number().int().nonnegative(),
        hasMore: z.boolean()
    })
    .strict();

/** A page of the machine feed. */
export type IntegrationFeedResponse = z.infer<typeof IntegrationFeedResponseSchema>;
