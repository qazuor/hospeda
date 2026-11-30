/**
 * @file receipt-links.test.ts
 * @description HOS-2713: the URLs behind «Ver» and «Descargar», and the download fetch.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildReceiptFileName,
    buildReceiptPdfUrl,
    buildReceiptsTabUrl,
    downloadReceiptPdf
} from '@/lib/account/receipt-links';

const RECEIPT = '33333333-3333-4333-8333-333333333333';

function pdfResponse({ status = 200, type = 'application/pdf' } = {}): Response {
    return new Response(status === 200 ? '%PDF-' : 'x', {
        status,
        headers: { 'content-type': type }
    });
}

describe('receipt URLs', () => {
    it('points the tab and one receipt at the localized account routes', () => {
        expect(buildReceiptsTabUrl({ locale: 'es' })).toBe('/es/mi-cuenta/recibos/');
        expect(buildReceiptPdfUrl({ locale: 'en', receiptId: RECEIPT })).toBe(
            `/en/mi-cuenta/recibos/${RECEIPT}/`
        );
    });

    it('names the file after the receipt number and keeps only safe characters', () => {
        expect(buildReceiptFileName({ receiptNumber: 42 })).toBe('comprobante-42.pdf');
        expect(buildReceiptFileName({ receiptNumber: '0001-00000042' })).toBe(
            'comprobante-0001-00000042.pdf'
        );
        expect(buildReceiptFileName({ receiptNumber: '../a b/c' })).toBe('comprobante-a-b-c.pdf');
        expect(buildReceiptFileName({ receiptNumber: '///' })).toBe('comprobante-recibo.pdf');
    });
});

describe('downloadReceiptPdf', () => {
    beforeEach(() => {
        URL.createObjectURL = vi.fn(() => 'blob:receipt');
        URL.revokeObjectURL = vi.fn();
    });

    it('fetches with the session cookie and clicks a download link carrying the file name', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(pdfResponse());
        const clicked: Array<{ href: string; download: string }> = [];
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
            this: HTMLAnchorElement
        ) {
            clicked.push({ href: this.href, download: this.download });
        });

        const result = await downloadReceiptPdf({
            url: '/es/mi-cuenta/recibos/x/',
            fileName: 'comprobante-1.pdf',
            fetchImpl
        });

        expect(result).toEqual({ ok: true });
        expect(fetchImpl).toHaveBeenCalledWith('/es/mi-cuenta/recibos/x/', {
            credentials: 'same-origin'
        });
        expect(clicked).toEqual([{ href: 'blob:receipt', download: 'comprobante-1.pdf' }]);
        click.mockRestore();
    });

    it('keeps the object URL alive for 10 seconds before revoking it', async () => {
        vi.useFakeTimers();
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        await downloadReceiptPdf({
            url: '/x',
            fileName: 'f.pdf',
            fetchImpl: vi.fn().mockResolvedValue(pdfResponse())
        });
        vi.advanceTimersByTime(9_999);
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt');
        click.mockRestore();
        vi.useRealTimers();
    });

    it.each([
        ['a 404 page', pdfResponse({ status: 404, type: 'text/html' })],
        ['a 200 that is not a PDF', pdfResponse({ type: 'text/html' })]
    ])('answers not-a-pdf for %s and saves nothing', async (_name, response) => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const result = await downloadReceiptPdf({
            url: '/x',
            fileName: 'f.pdf',
            fetchImpl: vi.fn().mockResolvedValue(response)
        });
        expect(result).toEqual({ ok: false, reason: 'not-a-pdf' });
        expect(click).not.toHaveBeenCalled();
        click.mockRestore();
    });

    it('answers network when the request itself fails', async () => {
        const result = await downloadReceiptPdf({
            url: '/x',
            fileName: 'f.pdf',
            fetchImpl: vi.fn().mockRejectedValue(new TypeError('offline'))
        });
        expect(result).toEqual({ ok: false, reason: 'network' });
    });
});
