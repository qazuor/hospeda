/**
 * The one conversion between the two money units of price alerts.
 *
 * @module services/alert/price-centavos
 */

/**
 * Converts the price of an accommodation (decimal currency units) to the integer centavos an alert
 * stores in `basePriceSnapshot`.
 *
 * @param price - A decimal amount, such as `19999.99`
 * @returns The amount in integer centavos
 */
export function toPriceCentavos(price: number): number {
    return Math.round(price * 100);
}
