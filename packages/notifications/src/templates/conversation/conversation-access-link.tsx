import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { buildInquiryExcerpt } from './inquiry-excerpt.js';

/**
 * Props for ConversationAccessLink email template.
 * Subject: {@link CONVERSATION_ACCESS_LINK_SUBJECT}.
 */
export interface ConversationAccessLinkProps {
    /** Name of the accommodation the conversation is about */
    accommodationName: string;
    /** Personal link that opens the conversation thread */
    accessUrl: string;
    /** Display name of the guest */
    guestName: string;
    /** Email locale. Copy is Spanish; included for caller parity */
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
    guestName
}: ConversationAccessLinkProps) {
    // The name is typed by an unverified guest: same neutralization as the verify email.
    const safeName = buildInquiryExcerpt({ message: guestName }).excerpt;

    return (
        <EmailLayout
            footerLink="none"
            previewText="Tu enlace de acceso a la conversación — Hospeda"
        >
            <Heading>Tu enlace de acceso</Heading>

            <Text style={styles.greeting}>Hola {safeName},</Text>

            <Text style={styles.paragraph}>
                Pediste volver a tu conversación sobre <strong>{accommodationName}</strong>. Usá el
                botón para abrirla y ver los mensajes o responder.
            </Text>

            <Button href={accessUrl}>Ver mi conversación</Button>

            <Callout tone="info">
                <Text style={styles.note}>
                    Este enlace es personal. No lo compartas: da acceso a tu conversación.
                </Text>
            </Callout>

            <Text style={styles.footerNote}>
                Si no pediste este enlace, podés ignorar este mensaje con tranquilidad.
            </Text>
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
