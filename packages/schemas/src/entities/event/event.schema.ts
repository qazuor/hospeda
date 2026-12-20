import { z } from 'zod';
import { BaseAdminFields } from '../../common/admin.schema.js';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { BaseContactFields } from '../../common/contact.schema.js';
import { I18nTextSchema, TranslationMetaSchema } from '../../common/i18n.schema.js';
import {
    EventIdSchema,
    EventLocationIdSchema,
    EventOrganizerIdSchema,
    UserIdSchema
} from '../../common/id.schema.js';
import { BaseLifecycleFields } from '../../common/lifecycle.schema.js';
import { BaseMediaFields } from '../../common/media.schema.js';
import { BaseModerationFields } from '../../common/moderation.schema.js';
import { BaseSeoFields, BaseSeoI18nFields } from '../../common/seo.schema.js';
import { BaseVisibilityFields } from '../../common/visibility.schema.js';
import { EventCategoryEnumSchema } from '../../enums/index.js';
import { TagSchema } from '../tag/tag.schema.js';
import { EventDateSchema } from './subtypes/event.date.schema.js';
import { EventPriceSchema } from './subtypes/event.price.schema.js';

/**
 * Event Schema - Main Entity Schema
 *
 * This schema defines the complete structure of an Event entity
 * using base field objects for consistency and maintainability.
 */
export const EventSchema = z.object({
    // Base fields
    id: EventIdSchema,
    ...BaseAuditFields,
    ...BaseLifecycleFields,
    ...BaseAdminFields,
    ...BaseModerationFields,
    ...BaseSeoFields,
    // HOS-3170: translated SEO overrides (en/pt); Spanish stays in `seo`.
    ...BaseSeoI18nFields,
    ...BaseVisibilityFields,
    // Tags
    tags: z.array(TagSchema).optional(),

    // Event-specific core fields
    slug: z
        .string({
            message: 'zodError.event.slug.required'
        })
        .min(1, { message: 'zodError.event.slug.min' }),

    name: z
        .string({
            message: 'zodError.event.name.required'
        })
        .min(3, { message: 'zodError.event.name.min' })
        .max(100, { message: 'zodError.event.name.max' }),

    summary: z
        .string({
            message: 'zodError.event.summary.required'
        })
        .min(10, { message: 'zodError.event.summary.min' })
        .max(300, { message: 'zodError.event.summary.max' }),

    description: z
        .string({
            message: 'zodError.event.description.required'
        })
        .min(50, { message: 'zodError.event.description.min' })
        .max(5000, { message: 'zodError.event.description.max' })
        .optional(),

    // SPEC-212: I18nText translations for multi-language content.
    // Mirror the plain text fields above (name/summary/description).
    // Nullish: DB columns are nullable jsonb with no default. Surfaced on
    // public + admin responses so web/admin can render en/pt.
    nameI18n: I18nTextSchema.nullish(),
    summaryI18n: I18nTextSchema.nullish(),
    descriptionI18n: I18nTextSchema.nullish(),

    /**
     * Per-field, per-locale translation curation metadata (SPEC-212).
     * Internal: exposed on admin responses only, never on public payloads.
     */
    translationMeta: TranslationMetaSchema.nullish(),

    category: EventCategoryEnumSchema,

    // Event dates and pricing
    date: EventDateSchema,
    pricing: EventPriceSchema.nullish(),

    isFeatured: z.boolean().default(false),

    // Author
    authorId: UserIdSchema,

    // Contact info
    ...BaseContactFields,

    // Media
    ...BaseMediaFields,

    // Location references
    locationId: EventLocationIdSchema.nullish(),
    organizerId: EventOrganizerIdSchema.nullish(),

    /**
     * HOS-3086: the next edition of this recurring event, linked by hand in
     * the admin. Once the chain reaches a published edition, this event's
     * public page answers 301 to it. Internal: never picked into the public
     * or protected payloads (an unpublished successor's id is not public);
     * the public payload carries the resolved `successor` instead.
     */
    succeededByEventId: EventIdSchema.nullish()
});

/**
 * Type export for the main Event entity
 */
export type Event = z.infer<typeof EventSchema>;
