import { Text } from '@react-email/components';
import { Button, type EmailFooterLocale, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy and link shown when an approved Partner needs to be claimed. */
export interface PartnerClaimNoticeProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly claimUrl: string;
    /** Mail language: the footer and its links follow it. Absent: `es`. */
    readonly locale?: EmailFooterLocale;
}

/** Email that lets the recipient claim an approved Partner. */
export function PartnerClaimNotice({
    preview,
    heading,
    paragraphs,
    cta,
    claimUrl,
    locale
}: PartnerClaimNoticeProps) {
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
            <Button href={claimUrl}>{cta}</Button>
        </EmailLayout>
    );
}
