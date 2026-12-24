import { Text } from '@react-email/components';
import { Button, type EmailFooterLocale, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { UnsubscribeLink, VenueEventFooter } from './venue-event-mail-parts.js';

/** Resolved copy and links of the venue-event reminder mail (HOS-2267). */
export interface VenueEventReminderProps {
    readonly preview: string;
    readonly heading: string;
    readonly body: string;
    /** Long date and hour of the occurrence, Argentina time. */
    readonly whenLine: string;
    readonly cta: string;
    /** Absolute URL of the venue page, anchored at the events section. */
    readonly ctaUrl: string;
    readonly ticketCta: string;
    /** Absolute ticket URL; absent, the "buy ticket" button is not rendered. */
    readonly ticketUrl: string | null;
    readonly unsubscribe: string;
    /** Absolute one-click unsubscribe URL of the subscription. */
    readonly unsubscribeUrl: string;
    readonly footer: string;
    /** Mail language: the footer and its links follow it. Absent: `es`. */
    readonly locale?: EmailFooterLocale;
}

/**
 * Reminder sent before an event the tourist asked to be told about. The copy is
 * resolved by the caller; this component only lays it out.
 *
 * @param props - The resolved copy and links.
 * @returns The mail body.
 */
export function VenueEventReminder({
    preview,
    heading,
    body,
    whenLine,
    cta,
    ctaUrl,
    ticketCta,
    ticketUrl,
    unsubscribe,
    unsubscribeUrl,
    footer,
    locale
}: VenueEventReminderProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            <Text>{body}</Text>
            <Text style={{ fontWeight: 'bold' }}>{whenLine}</Text>
            <Button href={ctaUrl}>{cta}</Button>
            {ticketUrl ? (
                <Button
                    href={ticketUrl}
                    variant="secondary"
                    utmContent="ticket-cta"
                >
                    {ticketCta}
                </Button>
            ) : null}
            <VenueEventFooter text={footer} />
            <UnsubscribeLink
                label={unsubscribe}
                href={unsubscribeUrl}
            />
        </EmailLayout>
    );
}
