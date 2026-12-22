import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { CONVERSATION_ACCESS_LINK_COPY } from './conversation-access-link.copy.js';
import { buildInquiryExcerpt } from './inquiry-excerpt.js';

/**
 * Props for ConversationAccessLink email template.
 * Subject: `buildConversationAccessLinkSubject({ locale })`.
 */
export interface ConversationAccessLinkProps {
    /** Name of the accommodation the conversation is about */
    accommodationName: string;
    /** Personal link that opens the conversation thread */
    accessUrl: string;
    /** Display name of the guest */
    guestName: string;
    /** Email locale: selects the copy (es, en, pt) */
    locale: 'es' | 'en' | 'pt';
}

/**
 * Email sent to an anonymous guest who asked for a new link to a conversation
 * that already exists and is verified (HOS-2779). It must not reuse the
 * verification copy: nothing is pending and the host already has the messages.
 *
 * @param props - Template data
 */
export function ConversationAccessLink({
    accommodationName,
    accessUrl,
    guestName,
    locale
}: ConversationAccessLinkProps) {
    const copy = CONVERSATION_ACCESS_LINK_COPY[locale] ?? CONVERSATION_ACCESS_LINK_COPY.es;
    // The name is typed by an unverified guest: same neutralization as the verify email.
    const safeName = buildInquiryExcerpt({ message: guestName }).excerpt;

    return (
        <EmailLayout
            locale={locale}
            footerLink="none"
            previewText={copy.previewText}
        >
            <Heading>{copy.heading}</Heading>

            <Text style={styles.greeting}>{copy.greeting.replace('{name}', safeName)}</Text>

            <Text style={styles.paragraph}>
                {copy.intro[0]}
                <strong>{accommodationName}</strong>
                {copy.intro[1]}
            </Text>

            <Button href={accessUrl}>{copy.button}</Button>

            <Callout tone="info">
                <Text style={styles.note}>{copy.privateNote}</Text>
            </Callout>

            <Text style={styles.footerNote}>{copy.ignoreNote}</Text>
        </EmailLayout>
    );
}

const styles = {
    greeting: {
        color: '#1e293b',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    note: {
        fontSize: '14px',
        lineHeight: '20px',
        margin: '0'
    },
    footerNote: {
        color: '#64748b',
        fontSize: '14px',
        lineHeight: '20px',
        margin: '24px 0 0',
        textAlign: 'center' as const
    }
};
