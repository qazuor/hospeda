import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy, base URL and locale of the referral reward earned mail (HOS-3061). */
export interface ReferralRewardEarnedProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/**
 * Tells a referrer that a referral they brought in earned them a reward, in one of two
 * variants (month applied, trial extended), and links to their referrals page. A banked
 * month is announced by the `referral.progress` mail instead (HOS-3103).
 * The copy is resolved by the caller; this component only lays it out.
 *
 * @param props - The resolved copy, the site base URL and the mail's locale.
 * @returns The mail body.
 */
export function ReferralRewardEarned({
    preview,
    heading,
    paragraphs,
    cta,
    baseUrl,
    locale
}: ReferralRewardEarnedProps) {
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
