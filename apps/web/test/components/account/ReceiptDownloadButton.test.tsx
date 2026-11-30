/**
 * @file ReceiptDownloadButton.test.tsx
 * @description HOS-2713: «Descargar» saves the PDF in place and reports a failure in place.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptDownloadButton } from '@/components/account/receipts/ReceiptDownloadButton.client';

const RECEIPT = '33333333-3333-4333-8333-333333333333';

function renderButton() {
    return render(
        <ReceiptDownloadButton
            receiptId={RECEIPT}
            receiptNumber="0001-00000042"
            locale="es"
        />
    );
}

describe('ReceiptDownloadButton', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('fetch', fetchMock);
        URL.createObjectURL = vi.fn(() => 'blob:receipt');
        URL.revokeObjectURL = vi.fn();
    });
    afterEach(() => vi.restoreAllMocks());

    it('names the receipt in its accessible name', () => {
        renderButton();
        expect(
            screen.getByRole('button', { name: 'Descargar el recibo n.º 0001-00000042' })
        ).toBeTruthy();
    });

    it('reads the receipt route of this origin and downloads it without navigating', async () => {
        fetchMock.mockResolvedValue(
            new Response('%PDF-', { status: 200, headers: { 'content-type': 'application/pdf' } })
        );
        const downloads: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
            this: HTMLAnchorElement
        ) {
            downloads.push(this.download);
        });

        renderButton();
        fireEvent.click(screen.getByRole('button'));

        await waitFor(() => expect(downloads).toEqual(['comprobante-0001-00000042.pdf']));
        expect(fetchMock).toHaveBeenCalledWith(`/es/mi-cuenta/recibos/${RECEIPT}/`, {
            credentials: 'same-origin'
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says so in place when the receipt could not be downloaded', async () => {
        fetchMock.mockResolvedValue(
            new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } })
        );
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

        renderButton();
        fireEvent.click(screen.getByRole('button'));

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe(
            'No pudimos descargar el recibo. Probá de nuevo en un momento.'
        );
        expect(click).not.toHaveBeenCalled();
    });
});
