import { z } from 'zod';

const OrderRequestId = z.uuid();

/**
 * Parse the owner purchase identity from a return URL.
 *
 * Mercado Pago may glue its own `?preapproval_id=` onto a back_url that already has a query, so
 * the value arrives as `<uuid>?preapproval_id=...` (measured on staging, HOS-3179). Only what
 * comes before that second `?` is ours, and it must be a whole UUID.
 *
 * @param input.search - `Astro.url.search` or `window.location.search`.
 * @returns The purchase id, or `null` when absent or malformed.
 */
export function parseReturnOrderRequestId(input: { readonly search: string }): string | null {
    const value = new URLSearchParams(input.search).get('compra')?.split('?')[0];
    const parsed = OrderRequestId.safeParse(value);
    return parsed.success ? parsed.data : null;
}
