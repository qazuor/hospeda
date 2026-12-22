import { Text } from '@react-email/components';
import { Button, type EmailFooterLocale, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy, link and optional door code of a venue guest-list mail (HOS-2274). */
export interface VenueGuestListNoticeProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    /** Absolute URL the call to action opens. */
    readonly ctaUrl: string;
    /** The short door code, shown large; only the sign-up confirmation carries one. */
    readonly code?: string;
    /** Mail language: the footer and its links follow it. Absent: `es`. */
    readonly locale?: EmailFooterLocale;
}

/**
 * One layout for the three guest-list mails (sign-up confirmed, cancelled by the venue,
 * cancelled by the guest). The copy is resolved by the caller; this component only lays it out.
 *
 * @param props - The resolved copy, the call-to-action link and the optional door code.
 * @returns The mail body.
 */
export function VenueGuestListNotice({
    preview,
    heading,
    paragraphs,
    cta,
    ctaUrl,
    code,
    locale
}: VenueGuestListNoticeProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the paragraphs are a fixed ordered list
                <Text key={index}>{paragraph}</Text>
            ))}
            {code ? (
                <Text
                    style={{
                        fontFamily: 'monospace',
                        fontSize: '28px',
                        fontWeight: 'bold',
                        letterSpacing: '4px',
                        margin: '16px 0'
                    }}
                >
                    {code}
                </Text>
            ) : null}
            <Button href={ctaUrl}>{cta}</Button>
        </EmailLayout>
    );
}
