/**
 * HOS-3277: number, file name and metadata title of a proposal (AC-2.5).
 */
import { describe, expect, it } from 'vitest';
import {
    buildProposalFileName,
    buildProposalMetadataTitle,
    formatProposalNumber
} from '../../../src/services/commercial-proposal/proposal-file-name';

describe('formatProposalNumber', () => {
    it.each([
        [1, 'P-0001'],
        [42, 'P-0042'],
        [9999, 'P-9999'],
        [12345, 'P-12345']
    ])('formats %i as %s', (number, expected) => {
        expect(formatProposalNumber(number)).toBe(expected);
    });
});

describe('buildProposalFileName', () => {
    it.each([
        ['es', 'hospeda-propuesta-0042-v2.pdf'],
        ['en', 'hospeda-proposal-0042-v2.pdf'],
        ['pt', 'hospeda-proposta-0042-v2.pdf']
    ] as const)('names a %s PDF %s', (locale, expected) => {
        expect(buildProposalFileName({ locale, number: 42, versionNumber: 2 })).toBe(expected);
    });

    it('does not cut a number of more than four digits', () => {
        expect(buildProposalFileName({ locale: 'es', number: 123456, versionNumber: 11 })).toBe(
            'hospeda-propuesta-123456-v11.pdf'
        );
    });

    it('holds nothing but the numbers it was given, whatever else the caller passes', () => {
        const input = {
            locale: 'es' as const,
            number: 42,
            versionNumber: 2,
            recipientName: 'Ana',
            amountMinor: 250000000
        };

        expect(buildProposalFileName(input)).toBe('hospeda-propuesta-0042-v2.pdf');
        expect(buildProposalMetadataTitle(input)).toBe('Propuesta comercial P-0042 v2');
    });
});

describe('buildProposalMetadataTitle', () => {
    it.each([
        ['es', 'Propuesta comercial P-0042 v2'],
        ['en', 'Commercial proposal P-0042 v2'],
        ['pt', 'Proposta comercial P-0042 v2']
    ] as const)('titles a %s PDF %s', (locale, expected) => {
        expect(buildProposalMetadataTitle({ locale, number: 42, versionNumber: 2 })).toBe(expected);
    });
});
