import { z } from 'zod';
import { NewsletterContentTypeEnum } from '../../enums/newsletter-content-type.enum.js';
import { NewsletterScheduleFrequencyEnum } from '../../enums/newsletter-schedule-frequency.enum.js';
import { NewsletterScheduleSendModeEnum } from '../../enums/newsletter-schedule-send-mode.enum.js';
import { NewsletterScheduleStateEnum } from '../../enums/newsletter-schedule-state.enum.js';
import { NewsletterSoftCapPolicyEnum } from '../../enums/newsletter-soft-cap-policy.enum.js';
import { DynamicBlockConfigSchema } from './newsletter-dynamic-block.schema.js';
import { NewsletterDocumentSchema } from './newsletter-resolved-content.schema.js';

const timeOfDayMinutes = z.number().int().min(0).max(1439);
const weekday = z.number().int().min(1).max(7);
const dayOfMonth = z.number().int().min(1).max(28);

/** Local recurrence; only the matching frequency can specify a weekday or month day. */
export const RecurrenceSchema = z.discriminatedUnion('frequency', [
    z.strictObject({
        frequency: z.literal(NewsletterScheduleFrequencyEnum.DAILY),
        timeOfDayMinutes
    }),
    z.strictObject({
        frequency: z.literal(NewsletterScheduleFrequencyEnum.WEEKLY),
        timeOfDayMinutes,
        weekday
    }),
    z.strictObject({
        frequency: z.literal(NewsletterScheduleFrequencyEnum.MONTHLY),
        timeOfDayMinutes,
        dayOfMonth
    })
]);

/** Validated local recurrence. */
export type NewsletterScheduleRecurrence = z.infer<typeof RecurrenceSchema>;

/** Locale supported by a recurring newsletter body. */
export const NewsletterScheduleLocaleSchema = z.enum(['es', 'en', 'pt']);

/** SHA-256 of a segment's visible selection, or an empty string for an unsegmented campaign. */
export const NewsletterScheduleSegmentKeySchema = z.string().regex(/^(?:[a-f0-9]{64})?$/);

/** Newsletter timestamps may be DB dates or JSON ISO strings. */
export const NewsletterScheduleTimestampSchema = z.union([
    z.date(),
    z.iso.datetime({ offset: true })
]);

/** Lifecycle limits shared by the schedule row and write inputs. */
export const NewsletterScheduleLimitsSchema = z.object({
    endsAt: NewsletterScheduleTimestampSchema.nullable(),
    maxEditions: z.number().int().positive().max(2147483647).nullable()
});

/** Stored schedule, with recurrence flattened as in the database. */
export const NewsletterScheduleSchema = NewsletterScheduleLimitsSchema.extend({
    id: z.uuid(),
    name: z.string().trim().min(1).max(120),
    state: z.enum(NewsletterScheduleStateEnum),
    frequency: z.enum(NewsletterScheduleFrequencyEnum),
    timeOfDayMinutes,
    weekday: weekday.nullable(),
    dayOfMonth: dayOfMonth.nullable(),
    currentVersionId: z.uuid().nullable(),
    nextSlotAt: NewsletterScheduleTimestampSchema.nullable(),
    nextActionAt: NewsletterScheduleTimestampSchema.nullable(),
    skipNextRun: z.boolean(),
    skipUntil: NewsletterScheduleTimestampSchema.nullable(),
    editionsSent: z.number().int().nonnegative(),
    activatedAt: NewsletterScheduleTimestampSchema.nullable(),
    pausedAt: NewsletterScheduleTimestampSchema.nullable(),
    endedAt: NewsletterScheduleTimestampSchema.nullable(),
    endedReason: z.enum(['manual', 'ends_at', 'max_editions']).nullable(),
    duplicatedFromId: z.uuid().nullable(),
    createdBy: z.uuid(),
    createdAt: NewsletterScheduleTimestampSchema,
    updatedAt: NewsletterScheduleTimestampSchema,
    deletedAt: NewsletterScheduleTimestampSchema.nullable()
});

/** Stored schedule projection. */
export type NewsletterSchedule = z.infer<typeof NewsletterScheduleSchema>;

/** Stored immutable version settings; localized documents are stored separately. */
export const NewsletterScheduleVersionSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    versionNumber: z.number().int().positive(),
    sendMode: z.enum(NewsletterScheduleSendModeEnum),
    softCapPolicy: z.enum(NewsletterSoftCapPolicyEnum),
    contentType: z.enum(NewsletterContentTypeEnum),
    segmentBy: z.literal('roles').nullish(),
    enabledLocales: z
        .array(NewsletterScheduleLocaleSchema)
        .min(1)
        .refine((locales) => new Set(locales).size === locales.length, {
            message: 'Enabled locales must be unique'
        }),
    catchUpWindowHours: z.number().int().min(1).max(168),
    reviewWindowHours: z.number().int().positive().max(672).nullable(),
    blocks: z.array(DynamicBlockConfigSchema),
    createdBy: z.uuid(),
    createdAt: NewsletterScheduleTimestampSchema
});

/** Stored immutable version projection. */
export type NewsletterScheduleVersion = z.infer<typeof NewsletterScheduleVersionSchema>;

/** Editable content of a single localized body. */
export const NewsletterScheduleBodyInputSchema = z.strictObject({
    locale: NewsletterScheduleLocaleSchema,
    subject: z.string().trim().min(1).max(120),
    publicName: z.string().trim().min(1).max(80),
    bodyJson: NewsletterDocumentSchema
});

/** Stored localized body projection. */
export const NewsletterScheduleBodySchema = NewsletterScheduleBodyInputSchema.extend({
    id: z.uuid(),
    versionId: z.uuid(),
    createdAt: NewsletterScheduleTimestampSchema
});

/** Stored localized body. */
export type NewsletterScheduleBody = z.infer<typeof NewsletterScheduleBodySchema>;
