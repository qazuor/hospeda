/**
 * HOS-3317: the default email copy of a proposal version, in the three
 * languages. The message mentions the number and the validity date and never a
 * price or a plan name, and the recipient's name enters as a text node.
 */
import type { CommercialProposalLocale } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildDefaultProposalEmail } from '../../../src/services/commercial-proposal/proposal-email-copy';
import { formatProposalNumber } from '../../../src/services/commercial-proposal/proposal-file-name';

const LOCALES = ['es', 'en', 'pt'] as const satisfies readonly CommercialProposalLocale[];

/** The month name `formatDate` prints for each locale. */
const MONTH: Readonly<Record<CommercialProposalLocale, string>> = {
    es: 'abril',
    en: 'April',
    pt: 'abril'
};

/** The plain text of a TipTap document: every text node joined. */
function textOf(bodyJson: {
    readonly content?: readonly {
        readonly content?: readonly { readonly text?: string }[];
    }[];
}): string {
    return (bodyJson.content ?? [])
        .flatMap((node) => node.content ?? [])
        .map((node) => node.text ?? '')
        .join(' ');
}

describe('buildDefaultProposalEmail', () => {
    it.each(LOCALES)('mentions the number and the validity date in %s', (locale) => {
        const result = buildDefaultProposalEmail({
            locale,
            recipientName: 'Zulema Quiroga',
            number: 42,
            validUntil: '2026-04-15'
        });

        expect(result.subject).toContain(formatProposalNumber(42));
        const text = textOf(result.bodyJson);
        expect(text).toContain('Zulema Quiroga');
        expect(text).toContain(formatProposalNumber(42));
        expect(text).toContain('2026');
        expect(text).toContain(MONTH[locale]);
    });

    it('never mentions a price or a plan name', () => {
        const result = buildDefaultProposalEmail({
            locale: 'es',
            recipientName: 'Zulema',
            number: 42,
            validUntil: '2026-04-15'
        });

        const everything = `${result.subject} ${textOf(result.bodyJson)}`;
        expect(everything).not.toMatch(/25[.,]?000|ARS|US\$|R\$|Básico|Plan Zafiro/i);
    });

    it('puts the recipient name into its own text node, never concatenated into HTML', () => {
        const name = '<script>alert(1)</script>';
        const result = buildDefaultProposalEmail({
            locale: 'es',
            recipientName: name,
            number: 42,
            validUntil: '2026-04-15'
        });

        const paragraph = (result.bodyJson.content ?? [])[0] as {
            readonly type: string;
            readonly content?: readonly { readonly type: string; readonly text?: string }[];
        };
        expect(paragraph).toMatchObject({ type: 'paragraph' });
        expect(paragraph.content).toContainEqual({ type: 'text', text: name });
        // No other node embeds the name as part of a larger string.
        const nameNodes = (paragraph.content ?? []).filter((node) => node.text === name);
        expect(nameNodes).toHaveLength(1);
        expect(nameNodes[0]?.type).toBe('text');
    });
});
