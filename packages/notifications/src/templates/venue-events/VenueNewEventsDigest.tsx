import { Link, Section, Text } from '@react-email/components';
import { Button, type EmailFooterLocale, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { UnsubscribeLink, VenueEventFooter } from './venue-event-mail-parts.js';

/** One new event of a venue inside the digest, with its copy resolved. */
export interface VenueNewEventsDigestEvent {
    readonly title: string;
    /** When it happens, already formatted (Argentina time). */
    readonly whenLine: string;
    readonly ticketCta: string;
    /** Absolute ticket URL; absent, no ticket link is rendered. */
    readonly ticketUrl: string | null;
}

/** One followed venue inside the digest. */
export interface VenueNewEventsDigestVenue {
    readonly heading: string;
    readonly events: readonly VenueNewEventsDigestEvent[];
    /** "and N more" line; `null` when there is no overflow. */
    readonly more: string | null;
    readonly cta: string;
    /** Absolute URL of the venue page, anchored at the events section. */
    readonly ctaUrl: string;
    readonly unfollow: string;
    /** Absolute one-click unfollow URL of THIS venue (mandatory, HOS-2268 AC-14). */
    readonly unfollowUrl: string;
}

/** Resolved copy and links of the new-events digest (HOS-2268). */
export interface VenueNewEventsDigestProps {
    readonly preview: string;
    readonly heading: string;
    readonly intro: string;
    readonly venues: readonly VenueNewEventsDigestVenue[];
    readonly manage: string;
    /** Absolute URL of "Mi cuenta > Avisos de locales". */
    readonly manageUrl: string;
    readonly footer: string;
    /** Mail language: the footer and its links follow it. Absent: `es`. */
    readonly locale?: EmailFooterLocale;
}

/**
 * Digest of the new events of the venues a tourist follows. Every venue block
 * carries its own one-click unfollow link: it is the only way out of the digest.
 *
 * @param props - The resolved copy and links.
 * @returns The mail body.
 */
export function VenueNewEventsDigest({
    preview,
    heading,
    intro,
    venues,
    manage,
    manageUrl,
    footer,
    locale
}: VenueNewEventsDigestProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            <Text>{intro}</Text>
            {venues.map((venue) => (
                <Section key={venue.ctaUrl}>
                    <Heading accent="teal">{venue.heading}</Heading>
                    {venue.events.map((event) => (
                        <Text
                            key={`${event.title}|${event.whenLine}`}
                            style={{ margin: '0 0 12px' }}
                        >
                            <strong>{event.title}</strong>
                            <br />
                            {event.whenLine}
                            {event.ticketUrl ? (
                                <>
                                    <br />
                                    <Link href={event.ticketUrl}>{event.ticketCta}</Link>
                                </>
                            ) : null}
                        </Text>
                    ))}
                    {venue.more ? <Text>{venue.more}</Text> : null}
                    <Button href={venue.ctaUrl}>{venue.cta}</Button>
                    <UnsubscribeLink
                        label={venue.unfollow}
                        href={venue.unfollowUrl}
                    />
                </Section>
            ))}
            <VenueEventFooter text={footer} />
            <Text style={{ fontSize: '13px', margin: '0 0 8px' }}>
                <Link href={manageUrl}>{manage}</Link>
            </Text>
        </EmailLayout>
    );
}
