import { Text } from '@react-email/components';
import { type EmailFooterLocale, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy shown after a Partner application is rejected. */
export interface PartnerApplicationRejectedProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    /** Mail language: the footer and its links follow it. Absent: `es`. */
    readonly locale?: EmailFooterLocale;
}

/** Email communicating that a Partner application was rejected. */
export function PartnerApplicationRejected({
    preview,
    heading,
    paragraphs,
    locale
}: PartnerApplicationRejectedProps) {
    return (
        <EmailLayout
            locale={locale}
            footerLink="none"
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
        </EmailLayout>
    );
}
