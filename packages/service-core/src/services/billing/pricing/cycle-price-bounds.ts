import {
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../promo/provider-amount-floor.js';
import { cyclePriceRejection } from './cycle-price-authorization.js';

/**
 * Rejects a cycle price Mercado Pago would not accept, whether it is set on its own (action 19)
 * or together with the version it belongs to (action 18, HOS-4516).
 *
 * @param args.amount - The price in ARS minor units.
 * @throws ServiceError VALIDATION_ERROR when the amount is outside the provider's range.
 */
export function assertProviderPriceBounds(args: { readonly amount: number }): void {
    if (args.amount < PROVIDER_AMOUNT_FLOOR_MINOR) {
        throw cyclePriceRejection({
            reason: 'CYCLE_PRICE_BELOW_PROVIDER_MINIMUM',
            message: `El monto mínimo que acepta Mercado Pago es ARS ${PROVIDER_AMOUNT_FLOOR_MINOR / 100}.`
        });
    }
    if (args.amount > PROVIDER_AMOUNT_CEILING_MINOR) {
        throw cyclePriceRejection({
            reason: 'CYCLE_PRICE_ABOVE_PROVIDER_MAXIMUM',
            message: `El monto máximo que acepta Mercado Pago es ARS ${PROVIDER_AMOUNT_CEILING_MINOR / 100}.`
        });
    }
}
