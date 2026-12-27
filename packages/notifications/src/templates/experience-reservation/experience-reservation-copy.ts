/**
 * Copy of the departure reservation emails (HOS-1040), per locale. Kept here
 * because this package does not use `@repo/i18n`.
 */

/** Recipient language. */
export type ExperienceReservationNoticeLocale = 'es' | 'en' | 'pt';

/** Which of the ten notices is sent. */
export type ExperienceReservationNoticeKind =
    | 'requested'
    | 'new'
    | 'confirmed'
    | 'rejected'
    | 'expired'
    | 'cancelledByOwner'
    | 'cancelledByGuest'
    | 'rescheduled'
    | 'cancelledByStaff'
    | 'cancelledByStaffOwner';

interface NoticeCopy {
    readonly subject: (name: string) => string;
    readonly heading: string;
    readonly body: (input: { readonly name: string; readonly guest: string }) => string;
    readonly cta: string;
}

interface LocaleCopy {
    readonly greeting: (name: string) => string;
    readonly detailsLabel: string;
    readonly line: (input: { date: string; time: string; people: number }) => string;
    readonly codeLabel: string;
    readonly guideLabel: string;
    readonly expiresLabel: string;
    readonly noteLabel: string;
    readonly notices: Record<ExperienceReservationNoticeKind, NoticeCopy>;
}

const notice = (
    subject: NoticeCopy['subject'],
    heading: string,
    body: NoticeCopy['body'],
    cta: string
): NoticeCopy => ({ subject, heading, body, cta });

/** Every text of the ten notices. */
export const EXPERIENCE_RESERVATION_COPY: Record<ExperienceReservationNoticeLocale, LocaleCopy> = {
    es: {
        greeting: (name) => (name.trim() ? `Hola, ${name.trim()}:` : 'Hola:'),
        detailsLabel: 'La salida',
        line: ({ date, time, people }) =>
            `${people ? `${people} ${people === 1 ? 'lugar' : 'lugares'}, ` : ''}el ${date} a las ${time}`,
        codeLabel: 'Tu código:',
        guideLabel: 'Te guía:',
        expiresLabel: 'El pedido vence:',
        noteLabel: 'Mensaje de la experiencia:',
        notices: {
            requested: notice(
                (n) => `Recibimos tu pedido para ${n}`,
                'Recibimos tu pedido',
                ({ name }) =>
                    `Es una solicitud, todavía no una reserva confirmada, y no se cobra nada. ${name} tiene que responderte antes de que venza.`,
                'Ver mis reservas'
            ),
            new: notice(
                (n) => `Tenés un pedido nuevo en ${n}`,
                'Tenés un pedido nuevo',
                ({ name, guest }) =>
                    `${guest || 'Un viajero'} pidió lugares en ${name}. Confirmalo o rechazalo antes de que venza.`,
                'Ver los pedidos'
            ),
            confirmed: notice(
                (n) => `${n} confirmó tu reserva`,
                'Tu reserva está confirmada',
                ({ name }) => `${name} confirmó tu reserva.`,
                'Ver mi reserva'
            ),
            rejected: notice(
                (n) => `${n} no pudo confirmar tu pedido`,
                'No pudimos confirmar tu pedido',
                ({ name }) => `${name} no pudo aceptar tu pedido. Podés probar con otra fecha.`,
                'Ver mis reservas'
            ),
            expired: notice(
                (n) => `Tu pedido en ${n} venció sin respuesta`,
                'Tu pedido venció',
                ({ name }) =>
                    `${name} no respondió a tiempo. No hay ningún cargo ni consecuencia y podés volver a pedir.`,
                'Ver mis reservas'
            ),
            cancelledByOwner: notice(
                (n) => `${n} canceló tu reserva`,
                'Tu reserva fue cancelada',
                ({ name }) => `${name} canceló tu reserva. Lamentamos las molestias.`,
                'Ver mis reservas'
            ),
            cancelledByGuest: notice(
                (n) => `Cancelaron un pedido en ${n}`,
                'Un viajero canceló',
                ({ name, guest }) => `${guest || 'Un viajero'} canceló su reserva en ${name}.`,
                'Ver los pedidos'
            ),
            rescheduled: notice(
                (n) => `Cambió el horario de tu salida en ${n}`,
                'Cambió la fecha u hora',
                ({ name }) =>
                    `${name} cambió la fecha u hora de tu salida. Si no te sirve, podés cancelar hasta 2 horas antes del nuevo horario.`,
                'Ver mi reserva'
            ),
            cancelledByStaff: notice(
                (n) => `Se canceló tu salida en ${n}`,
                'La salida fue cancelada',
                ({ name }) => `El equipo de Hospeda canceló la salida de ${name}.`,
                'Ver mis reservas'
            ),
            cancelledByStaffOwner: notice(
                (n) => `Cancelamos una salida de ${n}`,
                'Cancelamos una salida tuya',
                ({ name }) =>
                    `El equipo de Hospeda canceló una salida de ${name} y avisó a quienes tenían pedidos.`,
                'Ver los pedidos'
            )
        }
    },
    en: {
        greeting: (name) => (name.trim() ? `Hi ${name.trim()},` : 'Hi,'),
        detailsLabel: 'The departure',
        line: ({ date, time, people }) =>
            `${people ? `${people} ${people === 1 ? 'seat' : 'seats'}, ` : ''}on ${date} at ${time}`,
        codeLabel: 'Your code:',
        guideLabel: 'Your guide:',
        expiresLabel: 'The request expires:',
        noteLabel: 'Message from the experience:',
        notices: {
            requested: notice(
                (n) => `We received your request for ${n}`,
                'We received your request',
                ({ name }) =>
                    `This is a request, not a confirmed booking yet, and nothing is charged. ${name} has to answer before it expires.`,
                'See my bookings'
            ),
            new: notice(
                (n) => `You have a new request for ${n}`,
                'You have a new request',
                ({ name, guest }) =>
                    `${guest || 'A traveller'} asked for seats on ${name}. Confirm or reject it before it expires.`,
                'See requests'
            ),
            confirmed: notice(
                (n) => `${n} confirmed your booking`,
                'Your booking is confirmed',
                ({ name }) => `${name} confirmed your booking.`,
                'See my booking'
            ),
            rejected: notice(
                (n) => `${n} could not confirm your request`,
                'We could not confirm your request',
                ({ name }) => `${name} could not accept your request. You can try another date.`,
                'See my bookings'
            ),
            expired: notice(
                (n) => `Your request for ${n} expired`,
                'Your request expired',
                ({ name }) =>
                    `${name} did not answer in time. Nothing is charged and you can request again.`,
                'See my bookings'
            ),
            cancelledByOwner: notice(
                (n) => `${n} cancelled your booking`,
                'Your booking was cancelled',
                ({ name }) => `${name} cancelled your booking. We are sorry.`,
                'See my bookings'
            ),
            cancelledByGuest: notice(
                (n) => `A booking was cancelled on ${n}`,
                'A traveller cancelled',
                ({ name, guest }) =>
                    `${guest || 'A traveller'} cancelled their booking on ${name}.`,
                'See requests'
            ),
            rescheduled: notice(
                (n) => `Your departure for ${n} moved`,
                'The date or time changed',
                ({ name }) =>
                    `${name} changed the date or time of your departure. If it does not suit you, you can cancel up to 2 hours before the new time.`,
                'See my booking'
            ),
            cancelledByStaff: notice(
                (n) => `Your departure for ${n} was cancelled`,
                'The departure was cancelled',
                ({ name }) => `The Hospeda team cancelled the departure of ${name}.`,
                'See my bookings'
            ),
            cancelledByStaffOwner: notice(
                (n) => `We cancelled a departure of ${n}`,
                'We cancelled one of your departures',
                ({ name }) =>
                    `The Hospeda team cancelled a departure of ${name} and told whoever had requests.`,
                'See requests'
            )
        }
    },
    pt: {
        greeting: (name) => (name.trim() ? `Olá, ${name.trim()}:` : 'Olá:'),
        detailsLabel: 'A saída',
        line: ({ date, time, people }) =>
            `${people ? `${people} ${people === 1 ? 'vaga' : 'vagas'}, ` : ''}em ${date} às ${time}`,
        codeLabel: 'Seu código:',
        guideLabel: 'Seu guia:',
        expiresLabel: 'O pedido vence:',
        noteLabel: 'Mensagem da experiência:',
        notices: {
            requested: notice(
                (n) => `Recebemos seu pedido para ${n}`,
                'Recebemos seu pedido',
                ({ name }) =>
                    `É uma solicitação, ainda não uma reserva confirmada, e nada é cobrado. ${name} precisa responder antes de vencer.`,
                'Ver minhas reservas'
            ),
            new: notice(
                (n) => `Você tem um novo pedido em ${n}`,
                'Você tem um novo pedido',
                ({ name, guest }) =>
                    `${guest || 'Um viajante'} pediu vagas em ${name}. Confirme ou recuse antes de vencer.`,
                'Ver pedidos'
            ),
            confirmed: notice(
                (n) => `${n} confirmou sua reserva`,
                'Sua reserva está confirmada',
                ({ name }) => `${name} confirmou sua reserva.`,
                'Ver minha reserva'
            ),
            rejected: notice(
                (n) => `${n} não pôde confirmar seu pedido`,
                'Não pudemos confirmar seu pedido',
                ({ name }) => `${name} não pôde aceitar seu pedido. Tente outra data.`,
                'Ver minhas reservas'
            ),
            expired: notice(
                (n) => `Seu pedido em ${n} venceu sem resposta`,
                'Seu pedido venceu',
                ({ name }) =>
                    `${name} não respondeu a tempo. Nada é cobrado e você pode pedir de novo.`,
                'Ver minhas reservas'
            ),
            cancelledByOwner: notice(
                (n) => `${n} cancelou sua reserva`,
                'Sua reserva foi cancelada',
                ({ name }) => `${name} cancelou sua reserva. Sentimos muito.`,
                'Ver minhas reservas'
            ),
            cancelledByGuest: notice(
                (n) => `Cancelaram um pedido em ${n}`,
                'Um viajante cancelou',
                ({ name, guest }) => `${guest || 'Um viajante'} cancelou a reserva em ${name}.`,
                'Ver pedidos'
            ),
            rescheduled: notice(
                (n) => `Mudou o horário da sua saída em ${n}`,
                'A data ou hora mudou',
                ({ name }) =>
                    `${name} mudou a data ou hora da sua saída. Se não servir, você pode cancelar até 2 horas antes do novo horário.`,
                'Ver minha reserva'
            ),
            cancelledByStaff: notice(
                (n) => `Sua saída em ${n} foi cancelada`,
                'A saída foi cancelada',
                ({ name }) => `A equipe da Hospeda cancelou a saída de ${name}.`,
                'Ver minhas reservas'
            ),
            cancelledByStaffOwner: notice(
                (n) => `Cancelamos uma saída de ${n}`,
                'Cancelamos uma saída sua',
                ({ name }) =>
                    `A equipe da Hospeda cancelou uma saída de ${name} e avisou quem tinha pedidos.`,
                'Ver pedidos'
            )
        }
    }
};

/**
 * Localised subject of a departure reservation notice.
 *
 * @param input - Locale, which notice and the experience name.
 * @returns `{ subject }`.
 */
export function buildExperienceReservationNoticeSubject(input: {
    readonly locale: ExperienceReservationNoticeLocale;
    readonly kind: ExperienceReservationNoticeKind;
    readonly experienceName: string;
}): { readonly subject: string } {
    const { subject } = EXPERIENCE_RESERVATION_COPY[input.locale].notices[input.kind];
    return { subject: subject(input.experienceName) };
}
