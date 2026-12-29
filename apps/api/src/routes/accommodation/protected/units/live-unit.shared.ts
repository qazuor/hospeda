/**
 * The check of the routes that work on the calendar of ONE unit (HOS-4088, HOS-4089).
 *
 * @module routes/accommodation/protected/units/live-unit.shared
 */
import { entityNotFoundError } from '@repo/service-core';
import { isLiveUnitOfListing } from '../../../../services/calendar-export/calendar-export.service';

/** One unit of one listing. */
export interface UnitScope {
    readonly accommodationId: string;
    readonly unitId: string;
}

/** The unit named by the path of the request, already validated. */
export const toUnitScope = (params: Record<string, unknown>): UnitScope => ({
    accommodationId: params.id as string,
    unitId: params.unitId as string
});

/**
 * Requires a live unit of that listing. Call it after checking the owner.
 *
 * @param scope - The unit and its listing
 * @throws {ServiceError} `NOT_FOUND` when the unit is deleted or of another listing
 */
export async function requireLiveUnit(scope: UnitScope): Promise<void> {
    if (!(await isLiveUnitOfListing(scope))) {
        throw entityNotFoundError({ entityName: 'accommodationUnit' });
    }
}
