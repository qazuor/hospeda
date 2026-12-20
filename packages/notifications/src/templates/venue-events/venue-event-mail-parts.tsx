import { Hr, Link, Text } from '@react-email/components';

/** Props of {@link UnsubscribeLink}. */
export interface UnsubscribeLinkProps {
    /** Visible label of the link. */
    readonly label: string;
    /** Absolute one-click unsubscribe URL (no session required). */
    readonly href: string;
}

const styles = {
    divider: { borderColor: '#e2e8f0', margin: '24px 0 12px' },
    small: { color: '#64748b', fontSize: '13px', lineHeight: '20px', margin: '0 0 8px' },
    link: { color: '#64748b', textDecoration: 'underline' }
} as const;

/**
 * The one-click unsubscribe link every venue-event mail carries (HOS-2267 6.5,
 * HOS-2268 AC-14). Its own component so each template shows it the same way.
 *
 * @param props - Label and absolute URL.
 * @returns The link in a small muted paragraph.
 */
export function UnsubscribeLink({ label, href }: UnsubscribeLinkProps) {
    return (
        <Text style={styles.small}>
            <Link
                href={href}
                style={styles.link}
            >
                {label}
            </Link>
        </Text>
    );
}

/**
 * Divider plus the small muted footer sentence of a venue-event mail.
 *
 * @param props - The footer text.
 * @returns The footer block.
 */
export function VenueEventFooter({ text }: { readonly text: string }) {
    return (
        <>
            <Hr style={styles.divider} />
            <Text style={styles.small}>{text}</Text>
        </>
    );
}
