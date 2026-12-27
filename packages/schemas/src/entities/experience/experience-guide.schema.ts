import { z } from 'zod';
import { AccommodationSpokenLanguageSchema } from '../accommodation/subtypes/accommodation.policies.schema.js';

/** Technical cap of guides per owner (HOS-1040); not a catalog limit. */
export const EXPERIENCE_GUIDE_CAP = 50;

/** Guide languages: the closed accommodation list, at least one, each once. */
export const ExperienceGuideLanguagesSchema = z
    .array(AccommodationSpokenLanguageSchema)
    .min(1, { message: 'zodError.experience.guide.languages.required' })
    .refine((values) => new Set(values).size === values.length, {
        message: 'zodError.experience.guide.languages.duplicate'
    });

const GuideNameSchema = z
    .string()
    .trim()
    .min(1, { message: 'zodError.experience.guide.name.required' })
    .max(80, { message: 'zodError.experience.guide.name.max' });

/** Body to add a guide to the owner's team. */
export const ExperienceGuideCreateSchema = z.strictObject({
    name: GuideNameSchema,
    languages: ExperienceGuideLanguagesSchema
});
/** Partial edit of a guide. The photo has its own routes. */
export const ExperienceGuidePatchSchema = ExperienceGuideCreateSchema.partial().refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'At least one field is required'
);
/** Route parameters of one guide. */
export const ExperienceGuideParamsSchema = z.object({ guideId: z.uuid() });
/** Owner-facing guide. */
export const ExperienceGuideSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    photoUrl: z.url().nullable(),
    languages: z.array(AccommodationSpokenLanguageSchema)
});
/** Owner collection. */
export const ExperienceGuidesSchema = z.object({ items: z.array(ExperienceGuideSchema) });
/** What the public page shows about the guide of a departure. */
export const PublicExperienceGuideSchema = ExperienceGuideSchema.omit({ id: true });
/** Acknowledgement of soft deletion. */
export const ExperienceGuideDeleteSchema = z.object({ deleted: z.literal(true) });

/** Create payload. */
export type ExperienceGuideCreate = z.infer<typeof ExperienceGuideCreateSchema>;
/** Patch payload. */
export type ExperienceGuidePatch = z.infer<typeof ExperienceGuidePatchSchema>;
/** Owner-facing guide. */
export type ExperienceGuide = z.infer<typeof ExperienceGuideSchema>;
/** Public guide projection. */
export type PublicExperienceGuide = z.infer<typeof PublicExperienceGuideSchema>;
