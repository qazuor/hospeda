/**
 * Admin AI translation routes (SPEC-212 T-009, T-010).
 *
 * Mounted at `/api/v1/admin/ai/translate/*` by the main router.
 * Translates records and corrects their translations. Gated by `AI_TRANSLATION_MANAGE`
 * (ADMIN and SUPER_ADMIN, HOS-4519); the batch also asks for `AI_SETTINGS_MANAGE`, as the AI
 * configuration does (SUPER_ADMIN).
 *
 * Routes:
 * - POST /         — translate a single entity's fields ("Translate now")
 * - POST /batch    — batch translate entities of a given type (paginated)
 * - PUT  /override — manually override a translation for a specific field+locale
 *
 * @module routes/ai/admin/translate
 */

import { PermissionEnum } from '@repo/schemas';
import { z } from 'zod';
import { adminMutationAudit } from '../../../middlewares/admin-mutation-audit';
import { adminAuthMiddleware } from '../../../middlewares/authorization';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import {
    applyManualOverride,
    batchTranslate,
    loadTranslatableFields,
    persistTranslations,
    type TranslatableEntityType,
    translateEntity
} from '../../../services/ai-translate.service';
import { meterTranslationSpend } from '../../../services/translation/translation-spend-metering';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { apiLogger } from '../../../utils/logger';

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const BatchTranslateRequestSchema = z.object({
    entityType: z.enum(['accommodation', 'destination', 'event', 'post', 'pointOfInterest']),
    cursor: z.string().optional(),
    batchSize: z.coerce.number().int().min(1).max(50).default(10)
});

/**
 * Entity types the single-entity translate and the override accept. HOS-2658
 * adds `venue` and `experience` (AC-30, AC-31); the batch enum above stays
 * unchanged (spec §7 out of scope).
 */
const SINGLE_ENTITY_TRANSLATABLE_TYPES = [
    'accommodation',
    'destination',
    'event',
    'post',
    'pointOfInterest',
    'venue',
    'experience'
] as const;

const TranslateEntityRequestSchema = z.object({
    entityType: z.enum(SINGLE_ENTITY_TRANSLATABLE_TYPES),
    entityId: z.string().uuid(),
    // The locale the editor is working in; translations flow OUT of it. Defaults
    // to Spanish for backward compatibility.
    sourceLocale: z.enum(['es', 'en', 'pt']).default('es'),
    // When omitted, the service translates every locale except the source that
    // is still missing a value.
    targetLocales: z.array(z.enum(['es', 'en', 'pt'])).optional()
});

const OverrideRequestSchema = z.object({
    entityType: z.enum(SINGLE_ENTITY_TRANSLATABLE_TYPES),
    entityId: z.string().uuid(),
    locale: z.enum(['en', 'pt']),
    fieldType: z.string().min(1).max(100),
    value: z.string()
});

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export const adminAiTranslateRoute = createRouter();

// Auth middleware for all routes
adminAiTranslateRoute.use('*', adminAuthMiddleware([PermissionEnum.AI_TRANSLATION_MANAGE]));
// The batch can spend a lot of AI in one go and no screen calls it: SUPER_ADMIN only (HOS-4519).
adminAiTranslateRoute.use('/batch', adminAuthMiddleware([PermissionEnum.AI_SETTINGS_MANAGE]));

// Per-user cost guard (HOS-325).
//
// This route drives a PAID LLM call and, unlike every `/api/v1/protected/ai/*`
// route, carries no AI quota or per-feature rate-limit middleware — its only
// throttle was the IP-keyed admin tier. HOS-325 relaxed that tier by design (it
// was strangling operators), which would otherwise have multiplied the provider
// spend a runaway client or a single compromised admin session can burn before
// anything stops it. This keeps a tight, user-keyed ceiling on exactly the
// endpoint where a request costs real money.
adminAiTranslateRoute.use(
    '*',
    createSlidingWindowPerUserRateLimit({
        windowMs: 60_000,
        max: 20,
        keyPrefix: 'admin:ai:translate'
    })
);

// ---------------------------------------------------------------------------
// POST / — translate a single entity's fields (admin "Translate now")
// ---------------------------------------------------------------------------

// Not built with createAdminRoute, so each route mounts the audit register itself (HOS-3790),
// after the permission gate and the rate limit above.
const auditTranslate = adminMutationAudit({
    audit: { entity: 'ai', action: 'translate' },
    requestBody: TranslateEntityRequestSchema
});

adminAiTranslateRoute.post('/', auditTranslate, async (c) => {
    const rawBody = await c.req.json();
    const parsed = TranslateEntityRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
        return c.json(
            {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' }
            },
            400
        );
    }

    const { entityType, entityId, sourceLocale, targetLocales } = parsed.data;
    const actor = getActorFromContext(c);

    apiLogger.info(
        { userId: actor.id, entityType, entityId, sourceLocale, targetLocales },
        'admin-ai-translate: single-entity translate'
    );

    try {
        const fields = await loadTranslatableFields(
            entityType as TranslatableEntityType,
            entityId,
            sourceLocale
        );

        if (fields === null) {
            return c.json(
                {
                    success: false,
                    error: { code: 'NOT_FOUND', message: `${entityType} not found` }
                },
                404
            );
        }

        if (Object.keys(fields).length === 0) {
            return c.json(
                {
                    success: false,
                    error: {
                        code: 'NO_FIELDS',
                        message: `No translatable text fields found for ${entityType} ${entityId}`
                    }
                },
                400
            );
        }

        // HOS-3213: this path called the provider with no `ai_usage` row, so staff
        // spend was invisible to the usage reports, and the daily cap (HOS-3098,
        // not built yet) will read this spend once it exists. One row per
        // request, written after persistence (`error` when persistence throws).
        const startedAtMs = Date.now();
        const result = await translateEntity({
            entityType: entityType as TranslatableEntityType,
            entityId,
            fields,
            sourceLocale,
            targetLocales,
            onlyMissing: true
        });
        const logContext = { entityType, entityId, sourceLocale, trigger: 'admin-translate-now' };

        try {
            await persistTranslations(
                entityType as TranslatableEntityType,
                entityId,
                fields,
                result.translations,
                result.provider,
                result.model,
                sourceLocale
            );
        } catch (persistError) {
            await meterTranslationSpend({
                userId: actor.id,
                result,
                startedAtMs,
                persistenceFailed: true,
                logContext
            });
            throw persistError;
        }

        await meterTranslationSpend({ userId: actor.id, result, startedAtMs, logContext });

        // One result per field and language that was missing (HOS-3959). The spend is already
        // recorded: a total failure can also have been charged by the provider.
        const succeededCount = result.translations.filter(({ success }) => success).length;
        const failedCount = result.translations.length - succeededCount;

        if (failedCount > 0 && succeededCount === 0) {
            apiLogger.error(
                { userId: actor.id, entityType, entityId, failedCount },
                'admin-ai-translate: no field could be translated'
            );
            return c.json(
                {
                    success: false,
                    error: { code: 'TRANSLATION_FAILED', message: 'Translation failed' }
                },
                500
            );
        }

        return c.json({
            success: true,
            data: {
                entityId: result.entityId,
                translations: result.translations,
                succeededCount,
                failedCount,
                totalTokens: result.totalTokens,
                provider: result.provider,
                model: result.model
            }
        });
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        apiLogger.error(
            { userId: actor.id, entityType, entityId, error: errorMessage },
            'admin-ai-translate: single-entity translate failed'
        );
        return c.json(
            {
                success: false,
                error: { code: 'TRANSLATION_FAILED', message: 'Translation failed' }
            },
            500
        );
    }
});

// ---------------------------------------------------------------------------
// POST /batch
// ---------------------------------------------------------------------------

const auditTranslateBatch = adminMutationAudit({
    audit: { entity: 'ai', action: 'translate-batch' },
    requestBody: BatchTranslateRequestSchema
});

adminAiTranslateRoute.post('/batch', auditTranslateBatch, async (c) => {
    const rawBody = await c.req.json();
    const parsed = BatchTranslateRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
        return c.json(
            {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' }
            },
            400
        );
    }

    const { entityType, cursor, batchSize } = parsed.data;
    const actor = getActorFromContext(c);

    apiLogger.info(
        { userId: actor.id, entityType, batchSize },
        'admin-ai-translate: batch started'
    );

    try {
        const result = await batchTranslate({
            entityType: entityType as TranslatableEntityType,
            cursor,
            batchSize,
            userId: actor.id
        });

        return c.json({
            success: true,
            data: {
                translated: result.translated,
                skipped: result.skipped,
                failed: result.failed,
                nextCursor: result.nextCursor,
                errors: result.errors
            }
        });
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        apiLogger.error(
            { userId: actor.id, entityType, error: errorMessage },
            'admin-ai-translate: batch failed'
        );
        return c.json(
            {
                success: false,
                error: { code: 'BATCH_FAILED', message: 'Batch translation failed' }
            },
            500
        );
    }
});

// ---------------------------------------------------------------------------
// PUT /override
// ---------------------------------------------------------------------------

const auditTranslateOverride = adminMutationAudit({
    audit: { entity: 'ai', action: 'translate-override' },
    requestBody: OverrideRequestSchema
});

adminAiTranslateRoute.put('/override', auditTranslateOverride, async (c) => {
    const rawBody = await c.req.json();
    const parsed = OverrideRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
        return c.json(
            {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid request body' }
            },
            400
        );
    }

    const { entityType, entityId, locale, fieldType, value } = parsed.data;
    const actor = getActorFromContext(c);

    apiLogger.info(
        { userId: actor.id, entityType, entityId, fieldType, locale },
        'admin-ai-translate: manual override'
    );

    try {
        const result = await applyManualOverride({
            entityType: entityType as TranslatableEntityType,
            entityId,
            fieldType,
            locale,
            value
        });

        if (!result.ok) {
            if (result.code === 'INVALID_FIELD') {
                return c.json(
                    {
                        success: false,
                        error: {
                            code: 'INVALID_FIELD',
                            message: `Field '${fieldType}' is not translatable for entity type '${entityType}'`
                        }
                    },
                    400
                );
            }
            if (result.code === 'INVALID_VALUE') {
                // HOS-3189: an SEO override outside the SeoSchema length bounds.
                return c.json(
                    {
                        success: false,
                        error: {
                            code: 'VALIDATION_ERROR',
                            message: `Value for '${fieldType}' is outside the allowed length`
                        }
                    },
                    400
                );
            }
            return c.json(
                {
                    success: false,
                    error: { code: 'NOT_FOUND', message: `${entityType} not found` }
                },
                404
            );
        }

        apiLogger.info(
            { userId: actor.id, entityType, entityId, fieldType, locale },
            'admin-ai-translate: manual override persisted'
        );

        return c.json({
            success: true,
            data: { entityType, entityId, fieldType, locale }
        });
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        apiLogger.error(
            { userId: actor.id, entityType, entityId, error: errorMessage },
            'admin-ai-translate: manual override failed'
        );
        return c.json(
            {
                success: false,
                error: { code: 'OVERRIDE_FAILED', message: 'Manual override failed' }
            },
            500
        );
    }
});
