/**
 * The conversion service the routes share (HOS-55, U13.13), with the readers of the owner's plan.
 *
 * @module services/accommodation-conversion
 */
import { VerticalEnum } from '@repo/schemas';
import { AccommodationConversionService } from '@repo/service-core';
import { UNIT_LIMIT_KEY_BY_FAMILY } from '../../../../../packages/verticals/src/publication/publication-types';
import { readEffectiveLimit } from '../../utils/listing-access/user-gate';
import { getConversionPorts } from '../../utils/listing-publication/conversion-ports';

/**
 * Requests, prepares, previews, sends, accepts, declines and cancels conversions. The caps are the
 * ones of the owner's plan, read as the unit and photo routes read them.
 */
export const conversionService = new AccommodationConversionService({
    readUnitLimit: ({ userId, family }) =>
        readEffectiveLimit({
            userId,
            vertical: VerticalEnum.ACCOMMODATION,
            key: UNIT_LIMIT_KEY_BY_FAMILY[family]
        }),
    readPhotoCaps: (input) => getConversionPorts().readPhotoCaps(input)
});
