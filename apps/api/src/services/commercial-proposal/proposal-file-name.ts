/**
 * @module services/commercial-proposal/proposal-file-name
 *
 * The number, file name and PDF metadata title of a commercial proposal
 * (HOS-3250, spec sections 9 and 13.2). They are built from the proposal number,
 * the version and the language only: never an amount or a recipient (AC-2.5).
 */

import type { CommercialProposalLocale } from '@repo/schemas';
import { PROPOSAL_COPY } from './proposal-copy';

/** The word the file name uses for a proposal, by language. */
const FILE_WORD: Readonly<Record<CommercialProposalLocale, string>> = {
    es: 'propuesta',
    en: 'proposal',
    pt: 'proposta'
};

/** Input of the file name and metadata title builders. */
export interface ProposalDocumentNameInput {
    readonly locale: CommercialProposalLocale;
    /** Sequential number of the proposal. */
    readonly number: number;
    readonly versionNumber: number;
}

/** The number padded to at least four digits; longer numbers are not cut. */
const padProposalNumber = (number: number): string => String(number).padStart(4, '0');

/**
 * How a proposal is named to people.
 *
 * @param number - Sequential number of the proposal
 * @returns For example `P-0042`
 */
export function formatProposalNumber(number: number): string {
    return `P-${padProposalNumber(number)}`;
}

/**
 * File name of the PDF of a version.
 *
 * @param input - Language, proposal number and version
 * @returns For example `hospeda-propuesta-0042-v2.pdf`
 */
export function buildProposalFileName({
    locale,
    number,
    versionNumber
}: ProposalDocumentNameInput): string {
    return `hospeda-${FILE_WORD[locale]}-${padProposalNumber(number)}-v${versionNumber}.pdf`;
}

/**
 * Title written in the PDF metadata.
 *
 * @param input - Language, proposal number and version
 * @returns For example `Propuesta comercial P-0042 v2`
 */
export function buildProposalMetadataTitle({
    locale,
    number,
    versionNumber
}: ProposalDocumentNameInput): string {
    return `${PROPOSAL_COPY[locale].title} ${formatProposalNumber(number)} v${versionNumber}`;
}
