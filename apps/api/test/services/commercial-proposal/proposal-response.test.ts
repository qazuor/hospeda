/** HOS-3280: the HTTP response of a proposal PDF is named and never cached. */
import { describe, expect, it } from 'vitest';
import { buildProposalFileName } from '../../../src/services/commercial-proposal/proposal-file-name';
import { buildProposalPdfResponse } from '../../../src/services/commercial-proposal/proposal-response';

describe('buildProposalPdfResponse', () => {
    it('serves the bytes as a private PDF under the proposal file name', async () => {
        const bytes = new Uint8Array([37, 80, 68, 70, 45]);
        const fileName = buildProposalFileName({ locale: 'pt', number: 7, versionNumber: 3 });

        const response = buildProposalPdfResponse({ bytes, fileName });

        expect(response.status).toBe(200);
        expect(Object.fromEntries(response.headers)).toEqual({
            'content-type': 'application/pdf',
            'content-disposition': 'inline; filename="hospeda-proposta-0007-v3.pdf"',
            'content-length': '5',
            'cache-control': 'private, no-store'
        });
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    });
});
