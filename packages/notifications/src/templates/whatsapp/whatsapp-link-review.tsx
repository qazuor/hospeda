import { Link, Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/**
 * Props of {@link WhatsappLinkRevokedByReview} (HOS-2939 D-2).
 */
export interface WhatsappLinkRevokedByReviewProps {
    /** Display name of the account whose link was revoked. */
    readonly recipientName: string;
    /** Absolute link to the assistant panel page. */
    readonly panelUrl: string;
    /** Absolute link to the contact page. */
    readonly contactUrl: string;
}

/**
 * Email to the account whose WhatsApp assistant link an admin revoked after a
 * review request from the number.
 *
 * ## Why it says so little
 *
 * The request came from whoever holds the number now, and that person must not
 * be exposed, nor this account's data to them. So the email states the fact,
 * says it was a team review, and gives two ways out: link a number again, or
 * write to us if it was not expected. It never names the requester, the
 * number or the reason.
 *
 * @param props - Template data.
 */
export function WhatsappLinkRevokedByReview({
    recipientName,
    panelUrl,
    contactUrl
}: WhatsappLinkRevokedByReviewProps) {
    return (
        <EmailLayout previewText="Desvinculamos tu WhatsApp del asistente de Hospeda">
            <Heading>Desvinculamos tu WhatsApp</Heading>

            <Text style={styles.greeting}>Hola {recipientName},</Text>

            <Text style={styles.paragraph}>
                Después de una revisión del equipo, desvinculamos el número de WhatsApp que tenías
                conectado al asistente de Hospeda. Tu cuenta y tus fichas siguen igual: solo dejó de
                funcionar el asistente por WhatsApp desde ese número.
            </Text>

            <Text style={styles.paragraph}>
                Si querés volver a usarlo, vinculá tu número desde tu panel.
            </Text>

            <Button href={panelUrl}>Ir al asistente</Button>

            <Text style={styles.paragraph}>
                Si no reconocés este cambio, <Link href={contactUrl}>escribinos</Link> y lo vemos.
            </Text>
        </EmailLayout>
    );
}

/**
 * Props of {@link WhatsappLinkReviewResolved} (HOS-2939 D-5).
 */
export interface WhatsappLinkReviewResolvedProps {
    /** Display name of the requester account. */
    readonly recipientName: string;
    /** Whether the number was freed. */
    readonly approved: boolean;
    /** Absolute link to the assistant panel page. */
    readonly panelUrl: string;
    /** Absolute link to the contact page. */
    readonly contactUrl: string;
}

/**
 * Email to the account that asked, from the bot, to free a number linked to
 * another account. It complements the WhatsApp notice, which may arrive late
 * (24 h window). A rejection never explains why: the admin's reason is
 * internal (AC-22). Nothing about the account that held the number appears.
 *
 * @param props - Template data.
 */
export function WhatsappLinkReviewResolved({
    recipientName,
    approved,
    panelUrl,
    contactUrl
}: WhatsappLinkReviewResolvedProps) {
    return (
        <EmailLayout
            previewText={
                approved
                    ? 'Liberamos el número de WhatsApp que pediste'
                    : 'Revisamos tu pedido sobre el número de WhatsApp'
            }
        >
            <Heading>{approved ? 'Ya podés vincular tu número' : 'Revisamos tu pedido'}</Heading>

            <Text style={styles.greeting}>Hola {recipientName},</Text>

            {approved ? (
                <>
                    <Text style={styles.paragraph}>
                        Revisamos tu pedido y liberamos el número de WhatsApp. Generá un código
                        nuevo desde tu panel (el botón «Vincular») y mandáselo al asistente desde
                        ese número.
                    </Text>
                    <Button href={panelUrl}>Vincular mi número</Button>
                </>
            ) : (
                <Text style={styles.paragraph}>
                    Revisamos tu pedido y por ahora no pudimos liberar el número de WhatsApp. Si
                    querés, <Link href={contactUrl}>escribinos</Link> y lo vemos juntos.
                </Text>
            )}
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
    }
};
