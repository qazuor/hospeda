import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { UnsubscribeLink, VenueEventFooter } from './venue-event-mail-parts.js';

/** Resolved copy and links of the venue-event change mail (HOS-2269). */
export interface VenueEventChangedProps {
    readonly preview: string;
    readonly heading: string;
    /** What happened, one paragraph per entry (suspended, rescheduled, resumed). */
    readonly paragraphs: readonly string[];
    /** Before and after of the schedule; absent when nothing but the suspension changed. */
    readonly beforeAfter: {
        readonly beforeLabel: string;
        readonly before: string;
        readonly afterLabel: string;
        readonly after: string;
    } | null;
    readonly cta: string;
    /** Absolute URL of the venue page, anchored at the events section. */
    readonly ctaUrl: string;
    readonly unsubscribe: string;
    /** Absolute one-click unsubscribe URL of the subscription. */
    readonly unsubscribeUrl: string;
    readonly footer: string;
}

/**
 * Notice that an event the tourist follows was rescheduled, suspended or resumed.
 * The copy is resolved by the caller; this component only lays it out.
 *
 * @param props - The resolved copy and links.
 * @returns The mail body.
 */
export function VenueEventChanged({
    preview,
    heading,
    paragraphs,
    beforeAfter,
    cta,
    ctaUrl,
    unsubscribe,
    unsubscribeUrl,
    footer
}: VenueEventChangedProps) {
    return (
        <EmailLayout previewText={preview}>
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            {beforeAfter ? (
                <>
                    <Text style={{ margin: '0 0 4px' }}>
                        <strong>{beforeAfter.beforeLabel}</strong> {beforeAfter.before}
                    </Text>
                    <Text style={{ margin: '0 0 16px' }}>
                        <strong>{beforeAfter.afterLabel}</strong> {beforeAfter.after}
                    </Text>
                </>
            ) : null}
            <Button href={ctaUrl}>{cta}</Button>
            <VenueEventFooter text={footer} />
            <UnsubscribeLink
                label={unsubscribe}
                href={unsubscribeUrl}
            />
        </EmailLayout>
    );
}
