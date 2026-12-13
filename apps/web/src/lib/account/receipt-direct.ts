/**
 * @file receipt-direct.ts
 * @description Opens one payment receipt PDF straight from the server, with the
 * owner's session (HOS-2682).
 *
 * The «Ver recibo» button of the «Recibimos tu pago» email leads to
 * `/{lang}/mi-cuenta/recibos/{id}/`. That page forwards the visitor's `Cookie`
 * to the API's owner-only PDF route and streams the file back from the web
 * origin, so the browser opens the PDF itself, full page, with no account page
 * around it. A cross-origin `<a href>` to the API could not do this: the API is
 * another origin and the link would travel without the session.
 *
 * The API answers 404 for a receipt that does not exist AND for one that is
 * somebody else's (`apps/api/docs/error-contract.md`), and this module keeps
 * that: both become `notFound`, as does a malformed id, so nothing here reveals
 * whether an id exists. A 400 from the API is an `error`, never `notFound`.
 */

import { RECEIPT_ACCESS_TOKEN_PATTERN } from '@repo/schemas';
import { getVisitorForwardHeaders } from '@/lib/api/visitor-ip-context';
import { getApiUrl, getInternalApiUrl, getInternalRequestSecret } from '@/lib/env';

/**
 * The id shape the API's `z.string().uuid()` accepts, so a malformed id is a
 * «not found» here and never a 400 there.
 */
const RECEIPT_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The `Accept` sent to the API. The API's validation middleware negotiates JSON
 * and rejects any other concrete type with 400 `INVALID_ACCEPT_HEADER`
 * (`apps/api/src/middlewares/validation.ts`), so `application/pdf` is refused even
 * on a route that answers a PDF. `*\/*` is on its allow list and still true: the
 * caller takes whatever the route returns.
 */
const RECEIPT_ACCEPT = '*/*';

/** How long the server waits for the API to render the PDF. */
const RECEIPT_TIMEOUT_MS = 15_000;

/**
 * Whether a route param is a well-formed receipt id.
 *
 * @param params.value - The raw route param.
 * @returns `true` only for a UUID the API would accept.
 */
export function isReceiptId({ value }: { readonly value: string | undefined }): boolean {
    return typeof value === 'string' && RECEIPT_ID_PATTERN.test(value);
}

/** What opening a receipt resulted in. */
export type ReceiptDirectOutcome =
    /** The PDF, ready to be returned to the browser as is. */
    | { readonly kind: 'pdf'; readonly response: Response }
    /** Missing, somebody else's, or malformed: one answer for all three. */
    | { readonly kind: 'notFound' }
    /** The session the middleware saw is no longer valid at the API. */
    | { readonly kind: 'signIn' }
    /** Anything else: the API failed or could not be reached. */
    | { readonly kind: 'error' };

/**
 * Whether a query value could be an emailed receipt token (HOS-2765). Shape only:
 * the API decides whether it opens anything.
 *
 * @param params.value - The raw `t` query value.
 */
export function isReceiptToken({ value }: { readonly value: string | null | undefined }): boolean {
    return typeof value === 'string' && RECEIPT_ACCESS_TOKEN_PATTERN.test(value);
}

/**
 * Calls one of the API's receipt PDF routes and wraps the answer for the browser.
 * Shared by the session route and the emailed-token route so both map statuses alike.
 */
async function fetchReceiptPdf({
    visibility,
    receiptId,
    credentials,
    fetchImpl
}: {
    readonly visibility: 'protected' | 'public';
    readonly receiptId: string;
    readonly credentials: Readonly<Record<string, string>>;
    readonly fetchImpl: typeof fetch;
}): Promise<ReceiptDirectOutcome> {
    let upstream: Response;
    try {
        // Resolved inside the `try`: a misconfigured env throws here, and that is an
        // `error` outcome (fallback viewer), never a 500.
        const internal = getInternalApiUrl();
        const base = internal ?? getApiUrl();
        // HOS-2765: the visitor IP is forwarded (HOS-1973) so the API's per-IP limit counts
        // the visitor, not the web container that every SSR call arrives from.
        const headers: Record<string, string> = {
            ...credentials,
            ...getVisitorForwardHeaders(),
            Accept: RECEIPT_ACCEPT
        };
        // Same rule as the API client (HOS-103): the shared secret only travels over
        // the internal network, so it can never leak through the public URL.
        const secret = internal ? getInternalRequestSecret() : undefined;
        if (secret) headers['X-Internal-Request'] = secret;
        upstream = await fetchImpl(
            `${base}/api/v1/${visibility}/billing-subscription/receipts/${encodeURIComponent(receiptId)}/pdf`,
            { headers, signal: AbortSignal.timeout(RECEIPT_TIMEOUT_MS) }
        );
    } catch {
        return { kind: 'error' };
    }

    // A 400 is NOT «not found»: the id was validated above, so a 400 is a contract
    // bug with the API. Hiding it behind the not-found page is what made the
    // rejected Accept header invisible (HOS-2682); `error` falls back to the viewer.
    if (upstream.status === 404) return { kind: 'notFound' };
    if (upstream.status === 401) return { kind: 'signIn' };
    const contentType = upstream.headers.get('content-type') ?? '';
    if (!upstream.ok || !contentType.includes('application/pdf') || !upstream.body) {
        return { kind: 'error' };
    }

    const outgoing = new Headers({
        'Content-Type': 'application/pdf',
        // A receipt names a private person: never stored by any cache.
        'Cache-Control': 'private, no-store',
        // HOS-2765: the URL carries a token, so nothing may leak it as a Referer.
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
    });
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) outgoing.set('Content-Disposition', disposition);
    const length = upstream.headers.get('content-length');
    if (length) outgoing.set('Content-Length', length);

    return {
        kind: 'pdf',
        response: new Response(upstream.body, { status: 200, headers: outgoing })
    };
}

/**
 * Fetches the owner's receipt PDF from the API and wraps it for the browser.
 *
 * @param params.receiptId - The receipt id from the route.
 * @param params.cookieHeader - The visitor's raw `Cookie` header.
 * @param params.fetchImpl - Injected `fetch`, for tests.
 * @returns The outcome; never throws.
 */
export async function openOwnReceiptPdf({
    receiptId,
    cookieHeader,
    fetchImpl = fetch
}: {
    readonly receiptId: string | undefined;
    readonly cookieHeader: string | undefined;
    readonly fetchImpl?: typeof fetch;
}): Promise<ReceiptDirectOutcome> {
    if (!receiptId || !isReceiptId({ value: receiptId })) return { kind: 'notFound' };
    if (!cookieHeader) return { kind: 'signIn' };
    return fetchReceiptPdf({
        visibility: 'protected',
        receiptId,
        credentials: { cookie: cookieHeader },
        fetchImpl
    });
}

/**
 * Opens a receipt PDF with the token of the payment email, with no session (HOS-2765).
 * The token travels in the `X-Receipt-Token` header, never in the API URL. A token
 * that opens nothing is `notFound`, the same answer as a receipt that does not exist.
 *
 * @param params.receiptId - The receipt id from the route.
 * @param params.token - The raw `t` query value.
 * @param params.fetchImpl - Injected `fetch`, for tests.
 * @returns The outcome; never throws.
 */
export async function openReceiptPdfWithToken({
    receiptId,
    token,
    fetchImpl = fetch
}: {
    readonly receiptId: string | undefined;
    readonly token: string | null | undefined;
    readonly fetchImpl?: typeof fetch;
}): Promise<ReceiptDirectOutcome> {
    if (!receiptId || !isReceiptId({ value: receiptId })) return { kind: 'notFound' };
    if (!token || !isReceiptToken({ value: token })) return { kind: 'notFound' };
    return fetchReceiptPdf({
        visibility: 'public',
        receiptId,
        credentials: { 'x-receipt-token': token },
        fetchImpl
    });
}
