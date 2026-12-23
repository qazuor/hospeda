import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy, base URL and locale of the redundant add-ons mail (HOS-3205). */
export interface RedundantAddonsNoticeProps {
    readonly preview: string;
    readonly heading: string;
    readonly intro: string;
    /** One resolved line per pack, each naming the pack, its listing and why it no longer helps. */
    readonly items: readonly string[];
    readonly closing: string;
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/**
 * Tells the owner that some live add-on packs stopped helping them after a plan upgrade or a
 * rubro change, with the reason of each, and links to the add-ons page where they can cancel.
 * It cancels nothing: the owner decides.
 */
export function RedundantAddonsNotice({
    preview,
    heading,
    intro,
    items,
    closing,
    cta,
    baseUrl,
    locale
}: RedundantAddonsNoticeProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            <Text>{intro}</Text>
            {items.map((item, index) => (
                // Two packs can read the same; the position keeps the key unique.
                // biome-ignore lint/suspicious/noArrayIndexKey: a static email list, never reordered
                <Text key={`${index}:${item}`}>{item}</Text>
            ))}
            <Text>{closing}</Text>
            <Button href={`${baseUrl}/${locale}/mi-cuenta/complementos/`}>{cta}</Button>
        </EmailLayout>
    );
}
