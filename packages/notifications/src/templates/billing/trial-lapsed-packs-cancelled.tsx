import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy, base URL and locale of the trial-lapsed packs mail (HOS-3206). */
export interface TrialLapsedPacksCancelledProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/**
 * Tells the owner that their packs were cancelled because the free trial ended without an
 * active plan, that they will not be charged again and that nothing is refunded, and links to
 * the plans page.
 */
export function TrialLapsedPacksCancelled({
    preview,
    heading,
    paragraphs,
    cta,
    baseUrl,
    locale
}: TrialLapsedPacksCancelledProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            <Button href={`${baseUrl}/${locale}/mi-cuenta/suscripcion/`}>{cta}</Button>
        </EmailLayout>
    );
}
