/**
 * @file to-experience-create-payload.ts
 * Shapes the experience create form values into the admin API request body.
 */

/** Whether a form field holds no value: never touched, or typed and then cleared. */
const isEmpty = (value: unknown): boolean => value === undefined || value === '';

/**
 * Builds the body of `POST /api/v1/admin/experiences` from the create form values.
 *
 * The create schema requires the `priceFrom` key to be present, with `null`
 * meaning "no price" (HOS-1943), while the form omits an untouched field and
 * holds `''` for a cleared one (HOS-3241). A price-on-request experience sends
 * no price and no unit, even if they were typed before the switch was turned on.
 *
 * Sending `null` for an empty priced listing is still rejected by the API's
 * cross-field rule, which then reports price and unit together.
 *
 * @param input - `values`: the create form values.
 * @returns `payload`: the values with explicit pricing fields.
 */
export function toExperienceCreatePayload({
    values
}: {
    readonly values: Readonly<Record<string, unknown>>;
}): { readonly payload: Record<string, unknown> } {
    const { priceFrom, priceUnit, isPriceOnRequest } = values;
    const onRequest = isPriceOnRequest === true;

    return {
        payload: {
            ...values,
            priceFrom: onRequest || isEmpty(priceFrom) ? null : priceFrom,
            priceUnit: onRequest || isEmpty(priceUnit) ? null : priceUnit
        }
    };
}
