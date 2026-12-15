import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Path of the Mi Cuenta referrals page, relative to the locale (HOS-3058 builds the page). */
export const REFERRAL_ACCOUNT_PATH = 'mi-cuenta/referidos';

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
 * Tells a referrer that a referral they brought in earned them a reward, in one of three
 * variants (month applied, trial extended, month banked), and links to their referrals page.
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
        <EmailLayout previewText={preview}>
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the paragraphs are a fixed ordered list
                <Text key={index}>{paragraph}</Text>
            ))}
            <Button href={`${baseUrl}/${locale}/${REFERRAL_ACCOUNT_PATH}/`}>{cta}</Button>
        </EmailLayout>
    );
}
