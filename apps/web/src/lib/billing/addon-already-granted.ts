/**
 * «Your plan already includes this add-on» (HOS-3221). The judgment is the API's: each offer
 * lists the verticals its purchase would refuse as `ALREADY_GRANTED`
 * (`alreadyGrantedVerticals`). Nothing here knows a plan or a capability.
 *
 * @module lib/billing/addon-already-granted
 */

/**
 * Whether a destination of `vertical` already has what the offer grants. A response without the
 * list (an API one release behind the web) includes nothing.
 *
 * @param input.offer - The offer, as the offers read returned it.
 * @param input.vertical - The destination's vertical.
 */
export function isAlreadyGranted(input: {
    readonly offer: { readonly alreadyGrantedVerticals?: readonly string[] };
    readonly vertical: string;
}): boolean {
    return input.offer.alreadyGrantedVerticals?.includes(input.vertical) === true;
}
