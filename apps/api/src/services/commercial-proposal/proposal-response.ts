/**
 * @module services/commercial-proposal/proposal-response
 *
 * Turns the PDF of a proposal into the HTTP response the browser saves
 * (HOS-3280). It names a prospect and an amount: never cached.
 */

/**
 * Wraps the bytes of a proposal PDF.
 *
 * @param input.bytes - The PDF file
 * @param input.fileName - Name from `buildProposalFileName`: no amount, no recipient
 * @returns A `Response` carrying `application/pdf`
 */
export function buildProposalPdfResponse({
    bytes,
    fileName
}: {
    readonly bytes: Uint8Array;
    readonly fileName: string;
}): Response {
    // A fresh, ArrayBuffer-backed copy: `Response` wants a BufferSource.
    return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${fileName}"`,
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': 'private, no-store'
        }
    });
}
