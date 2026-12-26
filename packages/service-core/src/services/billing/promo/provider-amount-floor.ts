import { PROVIDER_AMOUNT_FLOOR_MINOR, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';
import { PromoRedemptionReason } from './promo-redemption-reasons.js';

export { PROVIDER_AMOUNT_CEILING_MINOR, PROVIDER_AMOUNT_FLOOR_MINOR } from '@repo/schemas';

/**
 * Asserts that the composed promo amount meets Mercado Pago's minimum threshold.
 * @param input - The amount in minor units.
 * @throws ServiceError VALIDATION_ERROR `PROMO_BELOW_PROVIDER_MINIMUM` when
 *   `amountMinor` is below the provider floor.
 */
export function assertAboveProviderFloor(input: { readonly amountMinor: number }): void {
    if (input.amountMinor < PROVIDER_AMOUNT_FLOOR_MINOR) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The composed promo amount is below Mercado Pago minimum',
            undefined,
            PromoRedemptionReason.PROMO_BELOW_PROVIDER_MINIMUM
        );
    }
}
