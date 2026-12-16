import type { Experience } from '@repo/schemas';
import { ExperiencePriceUnitEnum, PublicationStatusEnum } from '@repo/schemas';

/** Whether a tourist can watch this experience, irrespective of its pricing. */
export function isPublishedAlertExperience({
    experience
}: {
    readonly experience: Experience;
}): boolean {
    return (
        !experience.deletedAt && experience.publicationStatus === PublicationStatusEnum.PUBLISHED
    );
}

/** Returns the comparable per-person price in ARS centavos, or null. */
export function readExperienceAlertPrice({
    experience
}: {
    readonly experience: Experience;
}): number | null {
    if (
        experience.isPriceOnRequest ||
        experience.priceUnit !== ExperiencePriceUnitEnum.PER_PERSON
    ) {
        return null;
    }
    return experience.priceFrom;
}
