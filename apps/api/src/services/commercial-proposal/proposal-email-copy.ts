/**
 * @module services/commercial-proposal/proposal-email-copy
 *
 * The default subject and message of a proposal email (HOS-3317, spec section
 * 13.3), in the three languages a proposal can be written in. The recipient's
 * name enters as a TipTap text node, never concatenated into HTML; the message
 * mentions the number and the validity date, never a price or a plan name. The
 * function does not receive the content, so it cannot leak it (AC-2.8).
 */

import { formatDate } from '@repo/i18n';
import type { CommercialProposalLocale, TiptapDocument } from '@repo/schemas';
import { formatProposalNumber } from './proposal-file-name';

/** The default email of one version, safe to hand to the send dialog. */
export interface ProposalDefaultEmail {
    readonly subject: string;
    readonly bodyJson: TiptapDocument;
}

/** The fixed strings of one language. */
interface ProposalEmailCopy {
    readonly subject: (number: string) => string;
    /** Greeting before the name, without the trailing comma. */
    readonly greeting: string;
    readonly message: (input: { readonly number: string; readonly validUntil: string }) => string;
}

/** Fixed copy of the default email by language, typed so a missing language fails to compile. */
const EMAIL_COPY: Readonly<Record<CommercialProposalLocale, ProposalEmailCopy>> = {
    es: {
        subject: (number) => `Propuesta ${number}`,
        greeting: 'Hola',
        message: ({ number, validUntil }) =>
            `te acercamos la propuesta ${number}, válida hasta el ${validUntil}.`
    },
    en: {
        subject: (number) => `Proposal ${number}`,
        greeting: 'Hi',
        message: ({ number, validUntil }) =>
            `please find the proposal ${number}, valid until ${validUntil}.`
    },
    pt: {
        subject: (number) => `Proposta ${number}`,
        greeting: 'Olá',
        message: ({ number, validUntil }) => `segue a proposta ${number}, válida até ${validUntil}.`
    }
};

/**
 * Builds the default email of a proposal version in its language. The name is a
 * TipTap text node inside the paragraph, so it is rendered as text and never
 * parsed as HTML.
 *
 * @param input - Language, recipient name, proposal number and validity date
 * @returns The subject and the TipTap document of the message
 */
export function buildDefaultProposalEmail({
    locale,
    recipientName,
    number,
    validUntil
}: {
    readonly locale: CommercialProposalLocale;
    readonly recipientName: string;
    readonly number: number;
    readonly validUntil: string;
}): ProposalDefaultEmail {
    const copy = EMAIL_COPY[locale];
    const reference = formatProposalNumber(number);
    // A date with no time: read as an Argentine instant it would print the
    // previous day, so it is formatted in UTC.
    const validUntilText = formatDate({
        date: new Date(`${validUntil}T00:00:00.000Z`),
        locale,
        options: { dateStyle: 'long', timeZone: 'UTC' }
    });
    return {
        subject: copy.subject(reference),
        bodyJson: {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        { type: 'text', text: `${copy.greeting} ` },
                        { type: 'text', text: recipientName },
                        {
                            type: 'text',
                            text: `, ${copy.message({ number: reference, validUntil: validUntilText })}`
                        }
                    ]
                }
            ]
        }
    };
}
