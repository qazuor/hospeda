import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy, base URL and locale of a referral progress mail (HOS-3103). */
export interface ReferralProgressProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/**
 * Tells a referrer how a referral they brought in is progressing (signed up, first payment,
 * annual cap reached) and links to their referrals page. The copy is resolved by the caller;
 * this component only lays it out.
 *
 * @param props - The resolved copy, the site base URL and the mail's locale.
 * @returns The mail body.
 */
export function ReferralProgress({
    preview,
    heading,
    paragraphs,
    cta,
    baseUrl,
    locale
}: ReferralProgressProps) {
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
            <Button href={`${baseUrl}/${locale}/mi-cuenta/referidos/`}>{cta}</Button>
        </EmailLayout>
    );
}
