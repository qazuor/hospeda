import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { countUnits, type UnitNoticeNoun } from './unit-notice-words.js';

/** One cap of units that leaves some over. */
export interface UnitDowngradeReminderChoice {
    /** How many units stay. */
    readonly targetLimit: number;
    /** How many the owner has published now. */
    readonly publishedCount: number;
    readonly noun: UnitNoticeNoun;
}

/** Props of {@link UnitDowngradeReminder}. */
export interface UnitDowngradeReminderProps {
    readonly planName: string;
    /** Already written for the reader, on the market's calendar. */
    readonly changeDate: string;
    /** Only the caps the owner has not chosen for. */
    readonly choices: readonly UnitDowngradeReminderChoice[];
    readonly subscriptionUrl: string;
}

/** Subject of {@link UnitDowngradeReminder}. */
export const UNIT_DOWNGRADE_REMINDER_SUBJECT = 'Elegí qué queda publicado cuando cambie tu plan';

/**
 * `billing.unit-downgrade-reminder` (HOS-55): the owner has a smaller plan queued, more units than it
 * covers, and has not chosen which ones stay.
 */
export function UnitDowngradeReminder({
    planName,
    changeDate,
    choices,
    subscriptionUrl
}: UnitDowngradeReminderProps) {
    return (
        <EmailLayout previewText={`El ${changeDate} tu plan pasa a ${planName}`}>
            <Heading>{UNIT_DOWNGRADE_REMINDER_SUBJECT}</Heading>
            <Text>
                El {changeDate} tu plan pasa a {planName}.
            </Text>
            {choices.map(({ targetLimit, publishedCount, noun }, index) => {
                const stays = countUnits({ count: targetLimit, noun });
                const over = publishedCount - targetLimit;
                return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: one entry per cap, in a fixed order.
                    <div key={`${noun.plural}-${index}`}>
                        <Text>
                            Vas a poder tener a la vista hasta {stays}, y hoy tenés {publishedCount}
                            .
                        </Text>
                        <Text>
                            Si no elegís, {targetLimit === 1 ? 'queda' : 'quedan'} {stays} por
                            antigüedad, empezando por lo que publicaste primero, y{' '}
                            {over === 1 ? 'se guarda' : 'se guardan'} {over}.
                        </Text>
                    </div>
                );
            })}
            <Text>
                Lo que se guarda no se ve, pero conserva fotos y calendario. Vuelve si subís de
                plan.
            </Text>
            <Button href={subscriptionUrl}>Elegir qué queda</Button>
        </EmailLayout>
    );
}
