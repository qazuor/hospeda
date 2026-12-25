import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Locales this notice is written in. */
export type VenueGroupNoticeLocale = 'es' | 'en' | 'pt';

/**
 * Which of the three group notices to render (HOS-2277): `joined` goes to the
 * organizer, `memberConfirmed` to the member who joined, `cancelled` to each
 * member when the group's reservation is cancelled.
 */
export type VenueGroupNoticeKind = 'joined' | 'memberConfirmed' | 'cancelled';

/** Who cancelled the group's reservation. */
export type VenueGroupCancelledBy = 'VENUE' | 'ORGANIZER';

/** Props of {@link VenueGroupNotice}. */
export interface VenueGroupNoticeProps {
    readonly kind: VenueGroupNoticeKind;
    readonly locale: VenueGroupNoticeLocale;
    readonly recipientName: string;
    /** User-supplied. Rendered as text, never as HTML. */
    readonly groupName: string;
    readonly venueName: string;
    /** Service date, `YYYY-MM-DD`. */
    readonly serviceDate: string;
    /** Arrival time, `HH:MM`. */
    readonly arrivalTime: string;
    /** User-supplied display name of the member who joined (`joined` only). */
    readonly memberName?: string;
    /** Who cancelled (`cancelled` only). Defaults to the venue. */
    readonly cancelledBy?: VenueGroupCancelledBy;
    readonly actionUrl: string;
}

interface BodyArgs {
    readonly group: string;
    readonly venue: string;
    readonly member: string;
    readonly cancelledBy: VenueGroupCancelledBy;
}

interface NoticeCopy {
    readonly subject: (args: BodyArgs) => string;
    readonly heading: (args: BodyArgs) => string;
    readonly body: (args: BodyArgs) => string;
    readonly cta: string;
}

interface LocaleCopy {
    readonly greeting: (name: string) => string;
    readonly detailsLabel: string;
    readonly line: (args: { group: string; date: string; time: string }) => string;
    readonly someone: string;
    readonly notices: Record<VenueGroupNoticeKind, NoticeCopy>;
}

/** Copy per locale. Kept here because this package does not use `@repo/i18n`. */
const COPY: Record<VenueGroupNoticeLocale, LocaleCopy> = {
    es: {
        greeting: (name) => (name.trim() ? `Hola, ${name.trim()}:` : 'Hola:'),
        detailsLabel: 'Tu grupo',
        line: ({ group, date, time }) => `${group}, el ${date} a las ${time}`,
        someone: 'Alguien',
        notices: {
            joined: {
                subject: ({ member, group }) => `${member} confirmó que va a ${group}`,
                heading: () => 'Alguien se sumó a tu grupo',
                body: ({ member, group, venue }) =>
                    `${member} confirmó que va con tu grupo "${group}" a ${venue}.`,
                cta: 'Ver mis reservas'
            },
            memberConfirmed: {
                subject: ({ group }) => `Confirmaste que vas a ${group}`,
                heading: () => 'Quedaste confirmado en el grupo',
                body: ({ group, venue }) =>
                    `Confirmaste que vas con el grupo "${group}" a ${venue}. Avisale al organizador si algo cambia: podés salirte del grupo hasta 2 horas antes.`,
                cta: 'Ver mis grupos'
            },
            cancelled: {
                subject: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} canceló la reserva de ${group}`
                        : `El organizador canceló la reserva de ${group}`,
                heading: () => 'La reserva del grupo fue cancelada',
                body: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} canceló la reserva del grupo "${group}". Lamentamos las molestias.`
                        : `El organizador canceló la reserva del grupo "${group}" en ${venue}, así que tu lugar ya no está reservado.`,
                cta: 'Ver mis grupos'
            }
        }
    },
    en: {
        greeting: (name) => (name.trim() ? `Hi ${name.trim()},` : 'Hi,'),
        detailsLabel: 'Your group',
        line: ({ group, date, time }) => `${group}, on ${date} at ${time}`,
        someone: 'Someone',
        notices: {
            joined: {
                subject: ({ member, group }) => `${member} is coming to ${group}`,
                heading: () => 'Someone joined your group',
                body: ({ member, group, venue }) =>
                    `${member} confirmed they are joining your group "${group}" at ${venue}.`,
                cta: 'See my reservations'
            },
            memberConfirmed: {
                subject: ({ group }) => `You are in: ${group}`,
                heading: () => 'You are confirmed in the group',
                body: ({ group, venue }) =>
                    `You confirmed you are joining the group "${group}" at ${venue}. Let the organizer know if anything changes: you can leave the group up to 2 hours before.`,
                cta: 'See my groups'
            },
            cancelled: {
                subject: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} cancelled the reservation for ${group}`
                        : `The organizer cancelled the reservation for ${group}`,
                heading: () => "The group's reservation was cancelled",
                body: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} cancelled the reservation of the group "${group}". We are sorry about that.`
                        : `The organizer cancelled the reservation of the group "${group}" at ${venue}, so your seat is no longer held.`,
                cta: 'See my groups'
            }
        }
    },
    pt: {
        greeting: (name) => (name.trim() ? `Olá, ${name.trim()}:` : 'Olá:'),
        detailsLabel: 'Seu grupo',
        line: ({ group, date, time }) => `${group}, em ${date} às ${time}`,
        someone: 'Alguém',
        notices: {
            joined: {
                subject: ({ member, group }) => `${member} confirmou presença em ${group}`,
                heading: () => 'Alguém entrou no seu grupo',
                body: ({ member, group, venue }) =>
                    `${member} confirmou que vai com o seu grupo "${group}" a ${venue}.`,
                cta: 'Ver minhas reservas'
            },
            memberConfirmed: {
                subject: ({ group }) => `Você confirmou presença em ${group}`,
                heading: () => 'Você está confirmado no grupo',
                body: ({ group, venue }) =>
                    `Você confirmou que vai com o grupo "${group}" a ${venue}. Avise o organizador se algo mudar: você pode sair do grupo até 2 horas antes.`,
                cta: 'Ver meus grupos'
            },
            cancelled: {
                subject: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} cancelou a reserva de ${group}`
                        : `O organizador cancelou a reserva de ${group}`,
                heading: () => 'A reserva do grupo foi cancelada',
                body: ({ group, venue, cancelledBy }) =>
                    cancelledBy === 'VENUE'
                        ? `${venue} cancelou a reserva do grupo "${group}". Lamentamos o transtorno.`
                        : `O organizador cancelou a reserva do grupo "${group}" em ${venue}, então o seu lugar não está mais reservado.`,
                cta: 'Ver meus grupos'
            }
        }
    }
};

function argsFor(props: {
    readonly locale: VenueGroupNoticeLocale;
    readonly groupName: string;
    readonly venueName: string;
    readonly memberName?: string;
    readonly cancelledBy?: VenueGroupCancelledBy;
}): BodyArgs {
    return {
        group: props.groupName,
        venue: props.venueName,
        member: props.memberName?.trim() || COPY[props.locale].someone,
        cancelledBy: props.cancelledBy ?? 'VENUE'
    };
}

/**
 * Builds the localised subject of a group notice.
 *
 * @param input - Locale, which notice and the user-visible names.
 * @returns `{ subject }`.
 */
export function buildVenueGroupNoticeSubject(input: {
    readonly locale: VenueGroupNoticeLocale;
    readonly kind: VenueGroupNoticeKind;
    readonly groupName: string;
    readonly venueName: string;
    readonly memberName?: string;
    readonly cancelledBy?: VenueGroupCancelledBy;
}): { readonly subject: string } {
    return {
        subject: COPY[input.locale].notices[input.kind].subject(argsFor(input))
    };
}

/**
 * One of the three group emails (HOS-2277), in the recipient's language. All
 * user-supplied strings (group, member, venue) are rendered as React text, so
 * they are HTML-escaped. It never shows a pass, a QR, an email or a phone.
 *
 * @param props - Template data.
 */
export function VenueGroupNotice({
    kind,
    locale,
    recipientName,
    groupName,
    venueName,
    serviceDate,
    arrivalTime,
    memberName,
    cancelledBy,
    actionUrl
}: VenueGroupNoticeProps) {
    const copy = COPY[locale];
    const notice = copy.notices[kind];
    const args = argsFor({ locale, groupName, venueName, memberName, cancelledBy });
    return (
        <EmailLayout
            locale={locale}
            previewText={notice.subject(args)}
        >
            <Heading>{notice.heading(args)}</Heading>
            <Text style={styles.paragraph}>{copy.greeting(recipientName)}</Text>
            <Text style={styles.paragraph}>{notice.body(args)}</Text>
            <Callout tone="info">
                <Text style={styles.label}>{copy.detailsLabel}</Text>
                <Text style={styles.value}>
                    {copy.line({ group: groupName, date: serviceDate, time: arrivalTime })}
                </Text>
            </Callout>
            <Button href={actionUrl}>{notice.cta}</Button>
        </EmailLayout>
    );
}

const styles = {
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    label: {
        fontSize: '13px',
        lineHeight: '18px',
        margin: '0 0 8px'
    },
    value: {
        fontSize: '15px',
        lineHeight: '22px',
        margin: '0'
    }
};
