/**
 * What the family of a listing (HOS-55) allows when it is created or its class changes: a common
 * listing (`SINGLE`), a complex or a hotel.
 *
 * @module accommodation.family-rules
 */
import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type Accommodation,
    type AccommodationCreateInput,
    type AccommodationFamily,
    type AccommodationTypeEnum,
    listFamilyCreateProblems,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types';
import { canUseAccommodationFamilies, UNIT_DERIVED_EXTRA_INFO_KEYS } from '../accommodation-unit';
import { readAccommodationFamily } from '../accommodation-unit/accommodation-family';

function isTypeAllowed(family: AccommodationFamily, type: AccommodationTypeEnum): boolean {
    return ACCOMMODATION_TYPES_BY_FAMILY[family].includes(type);
}

function typeNotAllowed(family: AccommodationFamily): ServiceError {
    return new ServiceError(
        ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY,
        `The accommodation type does not fit the family ${family}`,
        { allowed: ACCOMMODATION_TYPES_BY_FAMILY[family] }
    );
}

/**
 * Checks the family of a new listing.
 *
 * A complex or hotel needs the function on for its OWNER, whoever creates it. A common listing keeps
 * accepting the hotel classes while the owner does not have the function: there is no other place
 * for them to go.
 *
 * @param input.data - The creation, as the service validated it
 * @throws {ServiceError} `VALIDATION_ERROR` (400) when a field does not fit the family,
 *   `FAMILY_NOT_AVAILABLE` (422) when the owner does not have the function and
 *   `TYPE_NOT_ALLOWED_FOR_FAMILY` (422, `details.allowed`) when the class does not fit it
 */
export async function assertFamilyOnCreate({
    data
}: {
    readonly data: AccommodationCreateInput;
}): Promise<void> {
    const family = data.family ?? 'SINGLE';
    const problems = listFamilyCreateProblems({
        data: { ...data.extraInfo, ...data },
        derivedFields: ['price', ...UNIT_DERIVED_EXTRA_INFO_KEYS]
    });
    if (problems.length > 0) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `Fields that do not fit the family ${family}: ${problems.map(({ field }) => field).join(', ')}`,
            problems.map(({ field, message }) => ({ field, messageKey: message }))
        );
    }

    const typeFits = isTypeAllowed(family, data.type);
    // The common path never asks for the function: only a hotel class makes it matter.
    if (family === 'SINGLE' && typeFits) return;

    const available = await canUseAccommodationFamilies({ userId: data.ownerId });
    if (family === 'SINGLE') {
        if (available) throw typeNotAllowed(family);
        return;
    }
    if (!available) {
        throw new ServiceError(
            ServiceErrorCode.FAMILY_NOT_AVAILABLE,
            `The family ${family} is not available for this account`
        );
    }
    if (!typeFits) throw typeNotAllowed(family);
}

/**
 * Checks a change of class. A listing that keeps its class is never rejected, so an old common
 * listing of a hotel class goes on being edited as always.
 *
 * @param input.current - The listing before the edit
 * @param input.nextType - The class the edit carries, if any
 * @throws {ServiceError} `TYPE_NOT_ALLOWED_FOR_FAMILY` (422, `details.allowed`)
 */
export function assertTypeOnUpdate({
    current,
    nextType
}: {
    readonly current: Accommodation;
    readonly nextType: AccommodationTypeEnum | undefined;
}): void {
    if (nextType === undefined || nextType === current.type) return;
    const family = readAccommodationFamily(current);
    if (!isTypeAllowed(family, nextType)) throw typeNotAllowed(family);
}
