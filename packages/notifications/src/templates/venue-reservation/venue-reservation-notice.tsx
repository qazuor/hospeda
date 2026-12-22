import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Locales this notice is written in. */
export type VenueReservationNoticeLocale = 'es' | 'en' | 'pt';

/**
 * Which of the seven notices to render (HOS-2275). Three go to the venue owner
 * (`new`, `cancelledByGuest`) or the guest, as the table below says.
 */
export type VenueReservationNoticeKind =
    | 'requested'
    | 'new'
    | 'accepted'
    | 'rejected'
    | 'expired'
    | 'cancelledByVenue'
    | 'cancelledByGuest';

/** Props of {@link VenueReservationNotice}. */
export interface VenueReservationNoticeProps {
    readonly kind: VenueReservationNoticeKind;
    readonly locale: VenueReservationNoticeLocale;
    readonly recipientName: string;
    readonly venueName: string;
    /** Service date, `YYYY-MM-DD`. */
    readonly reservationDate: string;
    /** Arrival time, `HH:MM`. */
    readonly reservationTime: string;
    readonly partySize: number;
    readonly reservationKind: 'TABLE' | 'VIP';
    /** The guest's name (emails addressed to the venue). */
    readonly guestName?: string;
    /** Short code of the reservation (acceptance). */
    readonly shortCode?: string;
    /** The venue's free-text reason. Shown as written, never translated. */
    readonly decisionNote?: string;
    readonly actionUrl: string;
}

interface NoticeCopy {
    readonly subject: (venue: string) => string;
    readonly heading: string;
    readonly body: (args: { venue: string; guest: string }) => string;
    readonly cta: string;
}

interface LocaleCopy {
    readonly greeting: (name: string) => string;
    readonly detailsLabel: string;
    readonly kind: Record<'TABLE' | 'VIP', string>;
    readonly line: (args: { kind: string; date: string; time: string; people: number }) => string;
    readonly codeLabel: string;
    readonly noteLabel: string;
    readonly notices: Record<VenueReservationNoticeKind, NoticeCopy>;
}

/** Copy per locale. Kept here because this package does not use `@repo/i18n`. */
const COPY: Record<VenueReservationNoticeLocale, LocaleCopy> = {
    es: {
        greeting: (name) => (name.trim() ? `Hola, ${name.trim()}:` : 'Hola:'),
        detailsLabel: 'Tu reserva',
        kind: { TABLE: 'Mesa', VIP: 'VIP' },
        line: ({ kind, date, time, people }) =>
            `${kind} para ${people} ${people === 1 ? 'persona' : 'personas'}, el ${date} a las ${time}`,
        codeLabel: 'Tu código:',
        noteLabel: 'Mensaje del local:',
        notices: {
            requested: {
                subject: (venue) => `Pedimos tu reserva en ${venue}`,
                heading: 'Recibimos tu solicitud',
                body: ({ venue }) =>
                    `Es una solicitud, todavía no una reserva confirmada. ${venue} tiene hasta 24 horas para responderte (o hasta una hora antes de la fecha, lo que ocurra primero). Te avisamos por correo apenas conteste.`,
                cta: 'Ver mis reservas'
            },
            new: {
                subject: (venue) => `Nueva solicitud de reserva en ${venue}`,
                heading: 'Tenés una solicitud de reserva',
                body: ({ venue, guest }) =>
                    `${guest || 'Un cliente'} pidió una reserva en ${venue}. Aceptala o rechazala desde el panel antes de que venza: si nadie contesta, la solicitud se cierra sola y se liberan los lugares.`,
                cta: 'Abrir el panel de reservas'
            },
            accepted: {
                subject: (venue) => `${venue} aceptó tu reserva`,
                heading: 'Tu reserva está confirmada',
                body: ({ venue }) => `${venue} aceptó tu reserva. Mostrá este código al llegar.`,
                cta: 'Ver mi reserva'
            },
            rejected: {
                subject: (venue) => `${venue} no pudo aceptar tu reserva`,
                heading: 'No pudimos confirmar tu reserva',
                body: ({ venue }) =>
                    `${venue} no pudo aceptar tu solicitud. Podés probar con otra fecha u otro local.`,
                cta: 'Ver mis reservas'
            },
            expired: {
                subject: (venue) => `Tu solicitud en ${venue} venció sin respuesta`,
                heading: 'Tu solicitud venció',
                body: ({ venue }) =>
                    `${venue} no respondió a tiempo, así que cerramos la solicitud y liberamos tus lugares. No hay ningún cargo ni consecuencia. Podés volver a pedirla.`,
                cta: 'Ver mis reservas'
            },
            cancelledByVenue: {
                subject: (venue) => `${venue} canceló tu reserva`,
                heading: 'Tu reserva fue cancelada',
                body: ({ venue }) => `${venue} canceló tu reserva. Lamentamos las molestias.`,
                cta: 'Ver mis reservas'
            },
            cancelledByGuest: {
                subject: (venue) => `Se canceló una reserva en ${venue}`,
                heading: 'Una reserva fue cancelada',
                body: ({ venue, guest }) =>
                    `${guest || 'El cliente'} canceló su reserva en ${venue}. Los lugares quedaron libres.`,
                cta: 'Abrir el panel de reservas'
            }
        }
    },
    en: {
        greeting: (name) => (name.trim() ? `Hi ${name.trim()},` : 'Hi,'),
        detailsLabel: 'Your reservation',
        kind: { TABLE: 'Table', VIP: 'VIP' },
        line: ({ kind, date, time, people }) =>
            `${kind} for ${people} ${people === 1 ? 'person' : 'people'}, on ${date} at ${time}`,
        codeLabel: 'Your code:',
        noteLabel: 'Message from the venue:',
        notices: {
            requested: {
                subject: (venue) => `We sent your reservation request to ${venue}`,
                heading: 'We got your request',
                body: ({ venue }) =>
                    `This is a request, not a confirmed reservation yet. ${venue} has up to 24 hours to answer (or until one hour before the date, whichever comes first). We will email you as soon as they reply.`,
                cta: 'See my reservations'
            },
            new: {
                subject: (venue) => `New reservation request at ${venue}`,
                heading: 'You have a reservation request',
                body: ({ venue, guest }) =>
                    `${guest || 'A guest'} asked for a reservation at ${venue}. Accept or reject it from the panel before it expires: if nobody answers, the request closes by itself and the seats are released.`,
                cta: 'Open the reservations panel'
            },
            accepted: {
                subject: (venue) => `${venue} accepted your reservation`,
                heading: 'Your reservation is confirmed',
                body: ({ venue }) =>
                    `${venue} accepted your reservation. Show this code when you arrive.`,
                cta: 'See my reservation'
            },
            rejected: {
                subject: (venue) => `${venue} could not accept your reservation`,
                heading: "We couldn't confirm your reservation",
                body: ({ venue }) =>
                    `${venue} could not accept your request. You can try another date or another venue.`,
                cta: 'See my reservations'
            },
            expired: {
                subject: (venue) => `Your request at ${venue} expired without an answer`,
                heading: 'Your request expired',
                body: ({ venue }) =>
                    `${venue} did not answer in time, so we closed the request and released your seats. There is no charge and no consequence. You can request it again.`,
                cta: 'See my reservations'
            },
            cancelledByVenue: {
                subject: (venue) => `${venue} cancelled your reservation`,
                heading: 'Your reservation was cancelled',
                body: ({ venue }) =>
                    `${venue} cancelled your reservation. We are sorry about that.`,
                cta: 'See my reservations'
            },
            cancelledByGuest: {
                subject: (venue) => `A reservation at ${venue} was cancelled`,
                heading: 'A reservation was cancelled',
                body: ({ venue, guest }) =>
                    `${guest || 'The guest'} cancelled their reservation at ${venue}. The seats are free again.`,
                cta: 'Open the reservations panel'
            }
        }
    },
    pt: {
        greeting: (name) => (name.trim() ? `Olá, ${name.trim()}:` : 'Olá:'),
        detailsLabel: 'Sua reserva',
        kind: { TABLE: 'Mesa', VIP: 'VIP' },
        line: ({ kind, date, time, people }) =>
            `${kind} para ${people} ${people === 1 ? 'pessoa' : 'pessoas'}, em ${date} às ${time}`,
        codeLabel: 'Seu código:',
        noteLabel: 'Mensagem do estabelecimento:',
        notices: {
            requested: {
                subject: (venue) => `Enviamos seu pedido de reserva para ${venue}`,
                heading: 'Recebemos seu pedido',
                body: ({ venue }) =>
                    `Este é um pedido, ainda não uma reserva confirmada. ${venue} tem até 24 horas para responder (ou até uma hora antes da data, o que ocorrer primeiro). Avisamos por e-mail assim que responder.`,
                cta: 'Ver minhas reservas'
            },
            new: {
                subject: (venue) => `Novo pedido de reserva em ${venue}`,
                heading: 'Você tem um pedido de reserva',
                body: ({ venue, guest }) =>
                    `${guest || 'Um cliente'} pediu uma reserva em ${venue}. Aceite ou recuse pelo painel antes que expire: se ninguém responder, o pedido se encerra sozinho e os lugares são liberados.`,
                cta: 'Abrir o painel de reservas'
            },
            accepted: {
                subject: (venue) => `${venue} aceitou sua reserva`,
                heading: 'Sua reserva está confirmada',
                body: ({ venue }) => `${venue} aceitou sua reserva. Mostre este código ao chegar.`,
                cta: 'Ver minha reserva'
            },
            rejected: {
                subject: (venue) => `${venue} não pôde aceitar sua reserva`,
                heading: 'Não conseguimos confirmar sua reserva',
                body: ({ venue }) =>
                    `${venue} não pôde aceitar seu pedido. Você pode tentar outra data ou outro estabelecimento.`,
                cta: 'Ver minhas reservas'
            },
            expired: {
                subject: (venue) => `Seu pedido em ${venue} venceu sem resposta`,
                heading: 'Seu pedido venceu',
                body: ({ venue }) =>
                    `${venue} não respondeu a tempo, então encerramos o pedido e liberamos seus lugares. Não há cobrança nem consequência. Você pode pedir de novo.`,
                cta: 'Ver minhas reservas'
            },
            cancelledByVenue: {
                subject: (venue) => `${venue} cancelou sua reserva`,
                heading: 'Sua reserva foi cancelada',
                body: ({ venue }) => `${venue} cancelou sua reserva. Lamentamos o transtorno.`,
                cta: 'Ver minhas reservas'
            },
            cancelledByGuest: {
                subject: (venue) => `Uma reserva em ${venue} foi cancelada`,
                heading: 'Uma reserva foi cancelada',
                body: ({ venue, guest }) =>
                    `${guest || 'O cliente'} cancelou a reserva em ${venue}. Os lugares ficaram livres.`,
                cta: 'Abrir o painel de reservas'
            }
        }
    }
};

/**
 * Builds the localised subject of a reservation notice.
 *
 * @param input - Locale, which notice, and the venue's name.
 * @returns `{ subject }`.
 */
export function buildVenueReservationNoticeSubject(input: {
    readonly locale: VenueReservationNoticeLocale;
    readonly kind: VenueReservationNoticeKind;
    readonly venueName: string;
}): { readonly subject: string } {
    return { subject: COPY[input.locale].notices[input.kind].subject(input.venueName) };
}

/**
 * One of the seven reservation emails (HOS-2275), in the recipient's language.
 * It shows the reservation (kind, party, date and time) and, depending on the
 * notice, the short code or the venue's note. It never shows a phone number or
 * an email address.
 *
 * @param props - Template data.
 */
export function VenueReservationNotice({
    kind,
    locale,
    recipientName,
    venueName,
    reservationDate,
    reservationTime,
    partySize,
    reservationKind,
    guestName,
    shortCode,
    decisionNote,
    actionUrl
}: VenueReservationNoticeProps) {
    const copy = COPY[locale];
    const notice = copy.notices[kind];
    const detail = copy.line({
        kind: copy.kind[reservationKind],
        date: reservationDate,
        time: reservationTime,
        people: partySize
    });
    return (
        <EmailLayout
            locale={locale}
            previewText={notice.subject(venueName)}
        >
            <Heading>{notice.heading}</Heading>
            <Text style={styles.paragraph}>{copy.greeting(recipientName)}</Text>
            <Text style={styles.paragraph}>
                {notice.body({ venue: venueName, guest: guestName ?? '' })}
            </Text>
            <Callout tone="info">
                <Text style={styles.label}>{copy.detailsLabel}</Text>
                <Text style={styles.value}>{detail}</Text>
            </Callout>
            {kind === 'accepted' && shortCode ? (
                <Text style={styles.code}>
                    {copy.codeLabel} <strong>{shortCode}</strong>
                </Text>
            ) : null}
            {decisionNote && (kind === 'rejected' || kind === 'cancelledByVenue') ? (
                <Callout tone="info">
                    <Text style={styles.label}>{copy.noteLabel}</Text>
                    <Text style={styles.value}>{decisionNote}</Text>
                </Callout>
            ) : null}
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
    },
    code: {
        color: '#1e293b',
        fontSize: '18px',
        lineHeight: '26px',
        margin: '16px 0'
    }
};
