/**
 * @module services/commercial-proposal/proposal-render
 *
 * Draws the PDF of a commercial proposal (HOS-3280, spec section 9) with
 * `pdf-lib`: A4 portrait, the palette, margins and logo of the receipt.
 *
 * Deterministic: the only date is the issue instant and nothing is random, so
 * the same version gives the same bytes. It makes no network request.
 */

import type { ProposalPdfRendererPort, ProposalRenderInput } from '@repo/service-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { getReceiptLogoPng } from '../payment-receipt/receipt-logo';
import { createPageFlow, type Fonts, MARGIN } from '../pdf-kit';
import { buildProposalContent } from './proposal-content';
import {
    drawAlsoIncluded,
    drawConditions,
    drawFooter,
    drawHeader,
    drawPreparedFor,
    drawTotal,
    drawVertical,
    drawWatermark,
    FOOTER_RESERVE
} from './proposal-render.sections';

const BRAND = 'Hospeda';

/**
 * Renders one version of a proposal.
 *
 * @param input - The version to print; a draft gets a watermark on every page
 * @returns The complete PDF file
 */
export async function renderProposalPdf(input: ProposalRenderInput): Promise<Uint8Array> {
    const printable = buildProposalContent(input);
    const doc = await PDFDocument.create();
    doc.setTitle(printable.metadata.title);
    doc.setAuthor(BRAND);
    doc.setProducer(BRAND);
    doc.setCreator(BRAND);
    doc.setCreationDate(printable.metadata.issuedAt);
    doc.setModificationDate(printable.metadata.issuedAt);

    const fonts: Fonts = {
        regular: await doc.embedFont(StandardFonts.Helvetica),
        bold: await doc.embedFont(StandardFonts.HelveticaBold)
    };
    const logo = await doc.embedPng(getReceiptLogoPng());
    const flow = createPageFlow({
        doc,
        fonts,
        topMargin: MARGIN,
        bottomReserve: FOOTER_RESERVE
    });

    drawHeader({ flow, printable, logo, brand: BRAND });
    drawPreparedFor(flow, printable);
    for (const block of printable.verticals) drawVertical(flow, block);
    drawAlsoIncluded(flow, printable);
    drawTotal(flow, printable);
    drawConditions(flow, printable);
    flow.finish({
        footer: (page, index, total) => {
            drawFooter({ page, fonts, printable, index, total });
            if (printable.watermark) drawWatermark({ page, fonts, text: printable.watermark });
        }
    });

    return doc.save();
}

/** The renderer the proposal service receives. */
export const proposalPdfRenderer: ProposalPdfRendererPort = { render: renderProposalPdf };
