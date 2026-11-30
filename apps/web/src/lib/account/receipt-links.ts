/**
 * @file receipt-links.ts
 * @description Where a payment receipt lives for the owner, and how the «Descargar» action
 * fetches it (HOS-2713).
 *
 * «Ver» is a plain link to the same-origin receipt page (`/{lang}/mi-cuenta/recibos/{id}/`,
 * HOS-2682), which streams the PDF with the owner's session. A link needs no popup-blocker
 * workaround and no JavaScript. «Descargar» reads that same page with `fetch` and saves the
 * blob, so the owner stays on the list and a failure can be said in place instead of saving an
 * error page to disk.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The «Recibos» tab of Mi suscripción, without a locale. */
export const RECEIPTS_TAB_PATH = 'mi-cuenta/recibos';

/**
 * URL of the receipts tab.
 *
 * @param params.locale - Page locale.
 * @returns The localized tab URL.
 */
export function buildReceiptsTabUrl({ locale }: { readonly locale: SupportedLocale }): string {
    return buildUrl({ locale, path: RECEIPTS_TAB_PATH });
}

/**
 * URL that serves one receipt's PDF from the web origin.
 *
 * @param params.locale - Page locale.
 * @param params.receiptId - The receipt row id.
 * @returns The localized receipt URL.
 */
export function buildReceiptPdfUrl({
    locale,
    receiptId
}: {
    readonly locale: SupportedLocale;
    readonly receiptId: string;
}): string {
    return buildUrl({ locale, path: `${RECEIPTS_TAB_PATH}/${encodeURIComponent(receiptId)}` });
}

/**
 * File name offered when a receipt is saved. Only characters safe in a file name survive.
 *
 * @param params.receiptNumber - The receipt number, as printed on the receipt.
 * @returns For example `comprobante-42.pdf`.
 */
export function buildReceiptFileName({
    receiptNumber
}: {
    readonly receiptNumber: string | number;
}): string {
    const safe = String(receiptNumber)
        .replace(/[^0-9A-Za-z_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return `comprobante-${safe || 'recibo'}.pdf`;
}

/** What saving a receipt resulted in. */
export type ReceiptDownloadResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: 'not-a-pdf' | 'network' };

/**
 * Fetches a receipt PDF from the web origin and hands it to the browser as a download.
 * Never throws: a non-PDF answer (not found, sign-in page, API failure) is `not-a-pdf`.
 *
 * @param params.url - From {@link buildReceiptPdfUrl}.
 * @param params.fileName - From {@link buildReceiptFileName}.
 * @param params.fetchImpl - Injected `fetch`, for tests.
 * @returns Whether the file was handed to the browser.
 */
export async function downloadReceiptPdf({
    url,
    fileName,
    fetchImpl = fetch
}: {
    readonly url: string;
    readonly fileName: string;
    readonly fetchImpl?: typeof fetch;
}): Promise<ReceiptDownloadResult> {
    let response: Response;
    try {
        response = await fetchImpl(url, { credentials: 'same-origin' });
    } catch {
        return { ok: false, reason: 'network' };
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.includes('application/pdf')) {
        return { ok: false, reason: 'not-a-pdf' };
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Safari and older Firefox read the blob after the click returns: keep it alive for a while.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return { ok: true };
}
