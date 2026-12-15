import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Locales this notice is written in. */
export type ListingReviewReceivedLocale = 'es' | 'en' | 'pt';

/** Props of {@link ListingReviewReceived}. */
export interface ListingReviewReceivedProps {
    readonly recipientName: string;
    readonly locale: ListingReviewReceivedLocale;
    /** Name of the venue or experience that was reviewed. */
    readonly listingName: string;
    /** The review's average rating, 0-5. */
    readonly averageRating: number;
    /** Absolute link to the listing's received-reviews panel. */
    readonly panelUrl: string;
}

/** Copy per locale. Kept here because this package does not use `@repo/i18n`. */
const COPY = {
    es: {
        subject: (listing: string) => `Recibiste una reseña en ${listing}`,
        heading: 'Recibiste una reseña',
        body: (listing: string, rating: string) =>
            `Alguien dejó una reseña de ${rating} sobre 5 en ${listing} y ya es pública.`,
        hint: 'Podés leerla completa y responderla desde tu panel.',
        cta: 'Ver la reseña',
        greeting: (name: string) => (name.trim() ? `Hola, ${name.trim()}:` : 'Hola:')
    },
    en: {
        subject: (listing: string) => `You received a review on ${listing}`,
        heading: 'You received a review',
        body: (listing: string, rating: string) =>
            `Someone left a ${rating} out of 5 review on ${listing} and it is now public.`,
        hint: 'You can read it in full and reply to it from your panel.',
        cta: 'See the review',
        greeting: (name: string) => (name.trim() ? `Hi ${name.trim()},` : 'Hi,')
    },
    pt: {
        subject: (listing: string) => `Você recebeu uma avaliação em ${listing}`,
        heading: 'Você recebeu uma avaliação',
        body: (listing: string, rating: string) =>
            `Alguém deixou uma avaliação de ${rating} de 5 em ${listing} e ela já é pública.`,
        hint: 'Você pode lê-la completa e respondê-la a partir do seu painel.',
        cta: 'Ver a avaliação',
        greeting: (name: string) => (name.trim() ? `Olá, ${name.trim()}:` : 'Olá:')
    }
} as const;

/** Formats a rating with at most one decimal, using the locale's separator. */
function formatRating({
    value,
    locale
}: {
    readonly value: number;
    readonly locale: ListingReviewReceivedLocale;
}): string {
    const rounded = Math.round(value * 10) / 10;
    return locale === 'en' ? String(rounded) : String(rounded).replace('.', ',');
}

/**
 * Builds the localised subject of the review-received notice.
 *
 * @param input - Locale and the reviewed listing's name.
 * @returns `{ subject }`.
 */
export function buildListingReviewReceivedSubject(input: {
    readonly locale: ListingReviewReceivedLocale;
    readonly listingName: string;
}): { readonly subject: string } {
    return { subject: COPY[input.locale].subject(input.listingName) };
}

/**
 * Email telling the owner of a venue or experience that a review on it was
 * approved and is now public. It carries the rating, never the review text: an
 * excerpt in an inbox reads as the whole thing, and the link goes where the full
 * text and the reply box live together.
 *
 * @param props - Template data.
 */
export function ListingReviewReceived({
    recipientName,
    locale,
    listingName,
    averageRating,
    panelUrl
}: ListingReviewReceivedProps) {
    const copy = COPY[locale];
    return (
        <EmailLayout
            previewText={copy.subject(listingName)}
            locale={locale}
        >
            <Heading>{copy.heading}</Heading>
            <Text style={styles.paragraph}>{copy.greeting(recipientName)}</Text>
            <Text style={styles.paragraph}>
                {copy.body(listingName, formatRating({ value: averageRating, locale }))}
            </Text>
            <Text style={styles.paragraph}>{copy.hint}</Text>
            <Button href={panelUrl}>{copy.cta}</Button>
        </EmailLayout>
    );
}

const styles = {
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    }
};
