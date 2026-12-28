/**
 * @file VenueGuestListRegistered.tsx
 * @description What someone already on a guest list sees instead of the sign-up
 * form: that they are in, their entry code and the way to their reservations.
 */
import type { ReactNode } from 'react';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './VenueGuestListSignup.module.css';

/** Props of {@link VenueGuestListRegistered}. */
export interface VenueGuestListRegisteredProps {
    readonly className: string | undefined;
    /** Accessible name of the section. */
    readonly title: string;
    readonly shortCode: string;
    readonly locale: SupportedLocale;
    /** The date selector of a recurring event, so another date stays reachable. */
    readonly children?: ReactNode;
}

/** The «already signed up» state of a guest list. */
export function VenueGuestListRegistered({
    className,
    title,
    shortCode,
    locale,
    children
}: VenueGuestListRegisteredProps) {
    const { t } = createTranslations(locale);

    return (
        <section
            className={className}
            aria-label={title}
            data-testid="guest-list-registered"
        >
            {children}
            <p
                className={styles.success}
                role="status"
            >
                {t('venue.guestList.public.alreadyRegistered', 'Ya estás anotado en esta fecha.')}
            </p>
            <p className={styles.code}>
                {t('venue.guestList.public.code', 'Tu código: {{code}}', { code: shortCode })}
            </p>
            <a
                className={styles.link}
                href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
            >
                {t('venue.guestList.public.seeMine', 'Ver mis reservas')}
            </a>
        </section>
    );
}
