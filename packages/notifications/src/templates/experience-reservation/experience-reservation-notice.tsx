import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import {
    EXPERIENCE_RESERVATION_COPY,
    type ExperienceReservationNoticeKind,
    type ExperienceReservationNoticeLocale
} from './experience-reservation-copy.js';

/** Props of {@link ExperienceReservationNotice}. */
export interface ExperienceReservationNoticeProps {
    readonly kind: ExperienceReservationNoticeKind;
    readonly locale: ExperienceReservationNoticeLocale;
    readonly recipientName: string;
    readonly experienceName: string;
    /** Already formatted in Argentina time. */
    readonly departureDate: string;
    readonly departureTime: string;
    readonly partySize: number;
    readonly guestName?: string;
    readonly shortCode?: string;
    readonly guideName?: string;
    /** Formatted answer deadline, on the request notice. */
    readonly expiresAt?: string;
    readonly decisionNote?: string;
    readonly actionUrl: string;
}

/**
 * One of the departure reservation emails (HOS-1040), in the recipient's
 * language. It never shows a phone number or an email address.
 *
 * @param props - Template data.
 */
export function ExperienceReservationNotice(props: ExperienceReservationNoticeProps) {
    const copy = EXPERIENCE_RESERVATION_COPY[props.locale];
    const notice = copy.notices[props.kind];
    const extras = [
        [copy.codeLabel, props.shortCode],
        [copy.guideLabel, props.guideName],
        [copy.expiresLabel, props.expiresAt],
        [copy.noteLabel, props.decisionNote]
    ].filter((pair): pair is [string, string] => Boolean(pair[1]));
    return (
        <EmailLayout
            locale={props.locale}
            previewText={notice.subject(props.experienceName)}
        >
            <Heading>{notice.heading}</Heading>
            <Text style={styles.paragraph}>{copy.greeting(props.recipientName)}</Text>
            <Text style={styles.paragraph}>
                {notice.body({ name: props.experienceName, guest: props.guestName ?? '' })}
            </Text>
            <Callout tone="info">
                <Text style={styles.label}>{copy.detailsLabel}</Text>
                <Text style={styles.value}>
                    {copy.line({
                        date: props.departureDate,
                        time: props.departureTime,
                        people: props.partySize
                    })}
                </Text>
            </Callout>
            {extras.map(([label, value]) => (
                <Text
                    key={label}
                    style={styles.paragraph}
                >
                    {label} <strong>{value}</strong>
                </Text>
            ))}
            <Button href={props.actionUrl}>{notice.cta}</Button>
        </EmailLayout>
    );
}

const styles = {
    paragraph: { color: '#475569', fontSize: '16px', lineHeight: '24px', margin: '0 0 16px' },
    label: { fontSize: '13px', lineHeight: '18px', margin: '0 0 8px' },
    value: { fontSize: '15px', lineHeight: '22px', margin: '0' }
};
