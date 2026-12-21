import { z } from 'zod';

/**
 * Maximum number of destinations an experience can be offered in, the primary
 * one included (HOS-2640, owner decision 20/12). Fixed, identical for every plan
 * and never billed. The DB trigger in
 * `packages/db/src/migrations/extras/069-hos2640-experience-destination.constraints.sql`
 * hard-codes the same number.
 */
export const EXPERIENCE_MAX_DESTINATIONS = 5;

/** Maximum number of ADDITIONAL destinations (the total minus the primary). */
export const EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS = EXPERIENCE_MAX_DESTINATIONS - 1;

/**
 * Write-only list of the experience's ADDITIONAL destinations (HOS-2640).
 *
 * `undefined` leaves the set alone, `[]` clears it, a list replaces it. The
 * primary destination travels in `destinationId` and must NOT be repeated here
 * (the service rejects that: it depends on the primary, which this schema
 * cannot see).
 */
export const ExperienceAdditionalDestinationIdsSchema = z
    .array(z.string().uuid({ message: 'zodError.experience.additionalDestinationIds.invalidUuid' }))
    .max(EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS, {
        message: 'zodError.experience.additionalDestinationIds.tooMany'
    })
    .refine((ids) => new Set(ids).size === ids.length, {
        message: 'zodError.experience.additionalDestinationIds.duplicated'
    });

/** Read-back summary of one additional destination (protected and admin reads). */
export const ExperienceAdditionalDestinationSchema = z.object({
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string()
});

/** TypeScript type for {@link ExperienceAdditionalDestinationSchema}. */
export type ExperienceAdditionalDestination = z.infer<typeof ExperienceAdditionalDestinationSchema>;
