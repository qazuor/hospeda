/**
 * Accommodation import-from-URL route (SPEC-222 T-020).
 *
 * `POST /api/v1/protected/accommodations/import-from-url`
 *
 * Accepts an external listing URL, runs the stateless import pipeline
 * ({@link AccommodationImportService}), and returns a per-field draft for the
 * host to review before saving. Nothing is persisted here — the import is a
 * pure read/extract operation.
 *
 * ## Authorization (OR semantics)
 *
 * The route is for both NEW listings and EDITS, so a host may reach it with
 * either `ACCOMMODATION_CREATE`, `ACCOMMODATION_UPDATE_OWN`, or (admins)
 * `ACCOMMODATION_UPDATE_ANY`. `createProtectedRoute.requiredPermissions` uses
 * AND semantics (`hasAllPermissions`), which cannot express this OR, so the
 * factory only enforces authentication and the handler performs the OR check
 * explicitly.
 *
 * ## Legal confirmation (defense-in-depth)
 *
 * `AccommodationImportRequestSchema` already requires `legalConfirmed: true`
 * (the factory rejects anything else with 400). The handler re-asserts it
 * server-side so the guarantee does not depend solely on schema wiring.
 *
 * ## Rate limit
 *
 * A per-user sliding window of `HOSPEDA_IMPORT_RATE_LIMIT_RPH` requests/hour
 * (default 10) returns 429 + `Retry-After` on excess.
 *
 * ## AI extraction
 *
 * Strategy B only runs for sparse generic pages. Entitled users keep the
 * existing monthly quota; a new user without prior accommodation trial,
 * subscription, or published listing may start five imports per rolling 24h.
 * The AI slot is claimed before scrape work. Returning users and new users whose
 * cap is spent keep the structured scrape and receive a notice when AI
 * enrichment would otherwise have run (never an error status).
 *
 * @module apps/api/routes/accommodation/protected/import-from-url
 */

import type { AiService } from '@repo/ai-core';
import { recordAiUsage } from '@repo/ai-core';
import { AnalyticsEvents } from '@repo/analytics';
import { ExchangeRateModel } from '@repo/db';
import {
    type AccommodationImportAsyncStartResponse,
    type AccommodationImportRequest,
    AccommodationImportRequestSchema,
    AccommodationImportResponseSchema,
    type AiFeature,
    type LanguageEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import {
    AccommodationImportService,
    DolarApiClient,
    ExchangeRateApiClient,
    ExchangeRateConfigService,
    ExchangeRateFetcher,
    type ImportContext,
    type ImportDispatchResult,
    type RawExtraction,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';
import { captureServerAnalyticsEvent } from '../../../lib/analytics-client';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import { createConfiguredAiService } from '../../../services/ai-service.factory';
import { getValidMercadoLibreToken } from '../../../services/mercadolibre-oauth/ml-token.service';
import { getActorFromContext } from '../../../utils/actor';
import { warnMissingModelRate } from '../../../utils/ai-missing-model-rate';
import { loadModelRateOverrides } from '../../../utils/ai-rate-overrides';
import { env } from '../../../utils/env';
import { requireAccommodationImportAccess } from '../../../utils/listing-access/accommodation-import-access';
import {
    AI_ENTITLEMENT_KEY_BY_FEATURE,
    AI_LIMIT_KEY_BY_FEATURE
} from '../../../utils/listing-access/ai-quota-catalog';
import { type AiQuotaDecision, evaluateAiQuota } from '../../../utils/listing-access/ai-quota-gate';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { getVisitorContext } from '../../../utils/visitor-context';
import {
    AccommodationImportAiModelOutputSchema,
    type AccommodationImportAiOutput,
    AccommodationImportAiOutputSchema,
    type AiGateState,
    applyAiGateNotice,
    buildImportAiPrompt,
    mapAiOutputToRawExtraction,
    nullFieldsToUndefined
} from './import-from-url.ai';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** AI feature key for prompt resolution, provider routing, and usage metering. */
const FEATURE: AiFeature = 'accommodation_import';

/** Locale applied when the request omits one (Argentine market default). */
const DEFAULT_LOCALE: LanguageEnum = 'es';

/** One hour, in milliseconds — the rate-limit window. */
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

/** Map a non-throwing quota decision to the import route's structured-only notice. */
export function getImportAiBlockedReason(
    decision: AiQuotaDecision
): 'entitlement' | 'quota' | null {
    if (decision.allowed) return null;
    return decision.reason === 'entitlement' || decision.max === 0 ? 'entitlement' : 'quota';
}

/**
 * Extracts just the hostname from a URL for analytics, never the full URL
 * (which may carry tokens/PII). Returns `'invalid'` when unparseable.
 */
function safeHostname(rawUrl: string): string {
    try {
        return new URL(rawUrl).hostname;
    } catch {
        return 'invalid';
    }
}

/**
 * Zod-version-bridged parameter type for `AiService.generateObject`'s second
 * argument. `@repo/schemas` and `@repo/ai-core` pin the same Zod major but pnpm
 * may resolve them to different patch versions, producing a nominal `ZodType`
 * mismatch. The runtime schema is structurally identical and the explicit
 * `safeParse` below enforces the contract. Mirrors the cast in `search-chat.ts`.
 */
type GenerateObjectSchema = Parameters<AiService['generateObject']>[1];

// ---------------------------------------------------------------------------
// AI port builder
// ---------------------------------------------------------------------------

/**
 * Builds the `aiExtract` port.
 *
 * The returned function is invoked by `GenericAdapter` ONLY when Strategy B is
 * needed (sparse structured extraction). It:
 *   1. Calls the AI provider, meters the successful call, and maps the
 *      structured output into a {@link RawExtraction}.
 *   2. Returns `null` (degrading) on any provider/model error — that is a
 *      server-side condition.
 *
 * The route applies the effective-set gate before assembling this lazy provider
 * port; a blocked gate returns `null` without making a provider call.
 *
 * @param deps - The Hono context, the authenticated actor, and the gate flag.
 * @returns The `aiExtract` port for {@link ImportContext}.
 */
export function buildImportAiExtract(deps: {
    c: Context;
    actor: Actor;
    gate: AiGateState;
}): (input: { text: string; locale?: string }) => Promise<RawExtraction | null> {
    const { actor } = deps;

    return async ({ text, locale }) => {
        if (deps.gate.blockedReason !== null) return null;
        const startedAt = Date.now();
        try {
            const aiService = await createConfiguredAiService();
            // The model gets the strict schema (every field required + nullable, HOS-2250).
            // TYPE-WORKAROUND: pnpm may resolve @repo/schemas and @repo/ai-core to
            // different Zod patch versions, producing a nominal ZodType mismatch; the
            // runtime schema is identical and the safeParse below enforces the contract
            // (mirrors search-chat.ts).
            const outputSchema =
                AccommodationImportAiModelOutputSchema as unknown as GenerateObjectSchema;
            const result = await aiService.generateObject(
                {
                    feature: FEATURE,
                    prompt: buildImportAiPrompt(text),
                    locale: (locale as LanguageEnum) ?? DEFAULT_LOCALE
                },
                outputSchema
            );

            // `null` means "not on the page": drop it so the pipeline sees an absent
            // field, exactly as before strict mode.
            const parsed = AccommodationImportAiOutputSchema.safeParse(
                nullFieldsToUndefined({ value: result.object }).value
            );
            if (!parsed.success) {
                return null;
            }

            // Meter the successful call so the monthly quota actually increments.
            try {
                await recordAiUsage({
                    userId: actor.id,
                    feature: FEATURE,
                    provider: result.provider,
                    model: result.model,
                    promptTokens: result.usage.promptTokens,
                    completionTokens: result.usage.completionTokens,
                    latencyMs: Date.now() - startedAt,
                    status: 'success',
                    rateOverrides: await loadModelRateOverrides(),
                    onMissingRate: warnMissingModelRate
                });
            } catch (meterErr) {
                apiLogger.warn(
                    { err: meterErr instanceof Error ? meterErr.message : String(meterErr) },
                    'import-from-url: failed to record AI usage (extraction continues)'
                );
            }

            return mapAiOutputToRawExtraction(parsed.data as AccommodationImportAiOutput);
        } catch (err) {
            // Provider unconfigured / model error — degrade silently (not a plan issue).
            apiLogger.warn(
                { err: err instanceof Error ? err.message : String(err) },
                'import-from-url: AI extraction failed, degrading to structured-only'
            );
            return null;
        }
    };
}

// ---------------------------------------------------------------------------
// Dispatch response builder (HOS-50 / SPEC-277 R3 T-010)
// ---------------------------------------------------------------------------

/** The status code + body pair {@link buildImportFromUrlDispatchResponse} returns. */
export type ImportFromUrlDispatchResponse =
    | { readonly statusCode: 200; readonly body: ReturnType<typeof applyAiGateNotice> }
    | { readonly statusCode: 202; readonly body: AccommodationImportAsyncStartResponse };

/**
 * Builds the HTTP status code and response body for the import-from-url route
 * from the orchestrator's {@link ImportDispatchResult} (HOS-50 / SPEC-277 R3).
 *
 * Extracted as a pure function (no Hono `Context`) so both branches are
 * unit-testable without a full route harness — mirrors `handleImportStatusPoll`
 * in `import-from-url-status.ts` (T-011):
 *
 * - `dispatch.kind === 'async'` → `202` with the run handle
 *   (`runId`/`datasetId`/`source`/`startedAt`/`url`), echoed back verbatim by
 *   the client on every poll against the status route.
 * - `dispatch.kind === 'sync'` → `200` with the finalized response, after
 *   applying the AI-gate notice (unchanged from the pre-HOS-50 behavior).
 *
 * @param dispatch - The orchestrator's dispatch result.
 * @param gate - The AI gate state; applied as a notice on the sync branch only
 *   (the async branch has no AI extraction outcome to report yet).
 * @returns The status code and body the route handler should send.
 */
export function buildImportFromUrlDispatchResponse(
    dispatch: ImportDispatchResult,
    gate: AiGateState
): ImportFromUrlDispatchResponse {
    if (dispatch.kind === 'async') {
        return {
            statusCode: 202,
            body: {
                runId: dispatch.runId,
                datasetId: dispatch.datasetId,
                source: dispatch.source,
                startedAt: dispatch.startedAt,
                url: dispatch.url
            }
        };
    }

    return { statusCode: 200, body: applyAiGateNotice(dispatch.response, gate) };
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

/**
 * Protected route: `POST /api/v1/protected/accommodations/import-from-url`.
 *
 * Authenticated-user only — no accommodation permission is required (BETA-153).
 * This is a stateless pre-creation helper: it scrapes an external listing and
 * returns a per-field draft, persisting nothing. It deliberately mirrors the
 * auth model of `host-onboarding/start`, so a plain USER publishing their first
 * listing can import BEFORE the USER -> HOST promotion that happens later on the
 * mini-form submit. Abuse is bounded by auth + the per-user rate limit.
 */
export const protectedImportFromUrlRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/import-from-url',
    summary: 'Import accommodation data from an external URL',
    description:
        'Extracts structured accommodation data from an external listing URL and returns a ' +
        'per-field draft (with confidence + source) for the host to review before saving. ' +
        'Stateless — nothing is persisted. Reviews and ratings are never returned. ' +
        'AI-assisted extraction (for sparse pages) requires the accommodation_import entitlement ' +
        'and monthly quota, except new users without accommodation billing history or a published ' +
        'listing who receive up to five imports per rolling 24 hours.',
    tags: ['Accommodations'],
    requestBody: AccommodationImportRequestSchema,
    responseSchema: AccommodationImportResponseSchema,
    // Stateless read/extract — nothing is created, so respond 200 (not POST's default 201).
    successStatusCode: 200,
    options: {
        middlewares: [
            // Per-user 10/h (configurable) sliding window → 429 + Retry-After on excess.
            createSlidingWindowPerUserRateLimit({
                windowMs: RATE_LIMIT_WINDOW_MS,
                max: env.HOSPEDA_IMPORT_RATE_LIMIT_RPH,
                keyPrefix: 'import-from-url'
            })
        ]
    },
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const visitor = getVisitorContext(ctx);

        // Authorization: authenticated-user only (BETA-153). No accommodation
        // permission is required — this endpoint persists nothing (pure scrape +
        // draft return) and shares the auth model of `host-onboarding/start`, so a
        // plain USER can import their first listing BEFORE the USER -> HOST
        // promotion that happens on the mini-form submit. Auth is already
        // guaranteed by the protected-route tier; the per-user rate limit caps abuse.

        const input = body as AccommodationImportRequest;

        // Defense-in-depth: re-assert the legal confirmation server-side (AC-1).
        if (input.legalConfirmed !== true) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'You must confirm you have the right to import this listing before continuing.'
            );
        }

        const locale = input.locale ?? DEFAULT_LOCALE;
        const gate: AiGateState = { blockedReason: null };
        // Run the existing entitlement + monthly quota gate first. This keeps
        // entitled users on the exact same AI quota path as before; only the
        // missing-entitlement decision consults new-user history and the cap.
        const quota = await evaluateAiQuota({
            userId: actor.id,
            vertical: VerticalEnum.ACCOMMODATION,
            feature: FEATURE,
            entitlementKey: AI_ENTITLEMENT_KEY_BY_FEATURE.accommodation_import,
            limitKey: AI_LIMIT_KEY_BY_FEATURE.accommodation_import
        });
        if (!quota.allowed && quota.reason === 'entitlement') {
            const access = await requireAccommodationImportAccess({
                userId: actor.id,
                hasEntitlement: false
            });
            // A new user with a free slot keeps AI on. Everyone else (returning user,
            // or a new user whose rolling-24h cap is spent) keeps the structured
            // scrape and gets the plan notice; never an error status.
            if (!access.isNewUser || !access.aiEntitlementAllowed) {
                gate.blockedReason = 'entitlement';
            }
        } else {
            gate.blockedReason = getImportAiBlockedReason(quota);
        }

        const context: ImportContext = {
            locale,
            timeoutMs: env.HOSPEDA_IMPORT_FETCH_TIMEOUT_MS,
            apifyTimeoutMs: env.HOSPEDA_IMPORT_APIFY_TIMEOUT_MS,
            maxBytes: env.HOSPEDA_IMPORT_FETCH_MAX_BYTES,
            aiMaxChars: env.HOSPEDA_IMPORT_AI_MAX_CHARS,
            credentials: {
                apifyToken: env.HOSPEDA_APIFY_TOKEN,
                apifyAirbnbActor: env.HOSPEDA_APIFY_AIRBNB_ACTOR,
                apifyBookingActor: env.HOSPEDA_APIFY_BOOKING_ACTOR,
                googlePlacesApiKey: env.HOSPEDA_GOOGLE_PLACES_API_KEY
            },
            aiExtract: buildImportAiExtract({ c: ctx, actor, gate }),
            mercadoLibreTokenProvider: () => getValidMercadoLibreToken()
        };

        // Ephemeral, fire-and-forget analytics (no DB). No-op when analytics are
        // disabled. Only the hostname is sent — never the full URL (may carry
        // tokens/PII).
        const sourceHost = safeHostname(input.url);
        captureServerAnalyticsEvent({
            distinctId: actor.id,
            name: AnalyticsEvents.accommodationImportStarted,
            properties: {
                import_mode: 'request',
                import_source: sourceHost
            },
            ...(visitor ? { visitor } : {})
        });

        // Exchange-rate dependencies (BETA-181): a scraped USD price is
        // converted to ARS inside finalizeImportDraft when both are present.
        // Constructed here (route layer is allowed to read env; service-core
        // is not) — mirrors apps/api/src/routes/exchange-rates/public/convert.ts.
        const exchangeRateFetcher = new ExchangeRateFetcher({
            dolarApiClient: new DolarApiClient(),
            exchangeRateApiClient: new ExchangeRateApiClient({
                apiKey: env.HOSPEDA_EXCHANGE_RATE_API_KEY
            }),
            exchangeRateModel: new ExchangeRateModel()
        });
        const exchangeRateConfigService = new ExchangeRateConfigService({ logger: apiLogger });

        const service = new AccommodationImportService(
            { logger: apiLogger },
            { exchangeRateFetcher, exchangeRateConfigService }
        );
        const dispatch = await service.dispatchImportFromUrl(
            { url: input.url, locale, context },
            actor
        );
        const dispatchResponse = buildImportFromUrlDispatchResponse(dispatch, gate);

        if (dispatchResponse.statusCode === 202) {
            // Bypass the route factory's 200/201 typing — same pattern as
            // accommodation-external-reputation/protected/refresh.ts.
            return ctx.json(
                {
                    success: true,
                    data: dispatchResponse.body,
                    metadata: {
                        timestamp: new Date().toISOString(),
                        requestId: ctx.get('requestId') || 'unknown'
                    }
                },
                202
            );
        }

        const final = dispatchResponse.body;

        if (final.source === 'none') {
            captureServerAnalyticsEvent({
                distinctId: actor.id,
                name: AnalyticsEvents.accommodationImportFailed,
                properties: {
                    import_source: sourceHost,
                    failure_reason: gate.blockedReason ?? 'no_source_detected'
                },
                ...(visitor ? { visitor } : {})
            });
        } else {
            captureServerAnalyticsEvent({
                distinctId: actor.id,
                name: AnalyticsEvents.accommodationImportCompleted,
                properties: {
                    import_source: final.source,
                    partial: final.partial,
                    prefilled_field_count: final.methodsUsed.length
                },
                ...(visitor ? { visitor } : {})
            });
        }

        return final;
    }
});
