/**
 * @file ExperienceBookingSettings.client.tsx
 * @description «Recibir reservas» and the yearly season of an experience
 * (HOS-1040). Both are listing fields, saved through the owner PATCH. Turning
 * reservations on needs the departures capability; turning them off does not.
 *
 * @module components/experience/ExperienceBookingSettings
 */

import { ExperienceSeasonDaySchema } from '@repo/schemas';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Section } from '@/components/account/ui/Section';
import { Select } from '@/components/account/ui/Select';
import { SwitchRow } from '@/components/account/ui/Switch';
import { apiClient } from '@/lib/api/client';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './ExperienceDepartures.module.css';

/** Props of {@link ExperienceBookingSettings}. */
export interface ExperienceBookingSettingsProps {
    readonly id: string;
    readonly locale: SupportedLocale;
    /** The plan grants departures. */
    readonly canEnable: boolean;
    readonly acceptsReservations: boolean;
    /** `MM-DD`, or `null` without a season. */
    readonly seasonStart: string | null;
    readonly seasonEnd: string | null;
}

const DAYS = Array.from({ length: 31 }, (_, index) => String(index + 1).padStart(2, '0'));
const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));

/**
 * Renders the reservations switch and the season form.
 *
 * @param props - See {@link ExperienceBookingSettingsProps}.
 */
export function ExperienceBookingSettings({
    id,
    locale,
    canEnable,
    acceptsReservations,
    seasonStart,
    seasonEnd
}: ExperienceBookingSettingsProps) {
    const { t } = createTranslations(locale);
    const [accepts, setAccepts] = useState(acceptsReservations);
    const [season, setSeason] = useState({
        startDay: seasonStart?.slice(3) ?? '',
        startMonth: seasonStart?.slice(0, 2) ?? '',
        endDay: seasonEnd?.slice(3) ?? '',
        endMonth: seasonEnd?.slice(0, 2) ?? ''
    });
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ readonly ok: boolean; readonly text: string }>();
    const path = `/api/v1/protected/experiences/${encodeURIComponent(id)}`;
    const monthName = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });

    async function toggle(next: boolean) {
        const response = await apiClient.patch({ path, body: { acceptsReservations: next } });
        if (!response.ok) throw new Error(response.error.message);
        setAccepts(next);
    }

    async function save(body: { seasonStart: string | null; seasonEnd: string | null }) {
        setBusy(true);
        setMessage(undefined);
        const response = await apiClient.patch({ path, body });
        setBusy(false);
        setMessage(
            response.ok
                ? { ok: true, text: t('listing.departures.season.saved') }
                : { ok: false, text: translateApiError({ error: response.error, locale }) }
        );
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const start = `${season.startMonth}-${season.startDay}`;
        const end = `${season.endMonth}-${season.endDay}`;
        if (
            !ExperienceSeasonDaySchema.safeParse(start).success ||
            !ExperienceSeasonDaySchema.safeParse(end).success
        ) {
            setMessage({ ok: false, text: t('listing.departures.season.invalid') });
            return;
        }
        void save({ seasonStart: start, seasonEnd: end });
    }

    function clear() {
        setSeason({ startDay: '', startMonth: '', endDay: '', endMonth: '' });
        void save({ seasonStart: null, seasonEnd: null });
    }

    const select = (name: keyof typeof season, label: string) => (
        <Field
            locale={locale}
            idParts={{ prefix: 'season', name }}
            label={label}
        >
            <Select
                name={name}
                value={season[name]}
                onChange={(event) => setSeason({ ...season, [name]: event.target.value })}
            >
                <option value="">—</option>
                {(name.endsWith('Day') ? DAYS : MONTHS).map((value) => (
                    <option
                        key={value}
                        value={value}
                    >
                        {name.endsWith('Day')
                            ? Number(value)
                            : monthName.format(new Date(Date.UTC(2000, Number(value) - 1, 1)))}
                    </option>
                ))}
            </Select>
        </Field>
    );

    return (
        <Section
            helpId={sectionHelpId({ vertical: 'experience', slug: 'salidas' })}
            title={t('listing.departures.booking.title')}
        >
            <SwitchRow
                locale={locale}
                label={t('listing.departures.booking.accepts')}
                description={t('listing.departures.booking.acceptsHint')}
                checked={accepts}
                onChange={toggle}
                locked={
                    !canEnable && !accepts
                        ? {
                              planLabel: t('listing.departures.booking.lockedPlan'),
                              href: buildUrl({ locale, path: 'planes/experiencias/precios' })
                          }
                        : undefined
                }
            />
            <form
                className={styles.form}
                onSubmit={submit}
            >
                <p className={styles.hint}>{t('listing.departures.season.hint')}</p>
                <div className={styles.fieldPair}>
                    {select('startDay', t('listing.departures.season.startDay'))}
                    {select('startMonth', t('listing.departures.season.startMonth'))}
                </div>
                <div className={styles.fieldPair}>
                    {select('endDay', t('listing.departures.season.endDay'))}
                    {select('endMonth', t('listing.departures.season.endMonth'))}
                </div>
                <div className={styles.actions}>
                    <Button
                        type="submit"
                        disabled={busy}
                    >
                        {t('listing.departures.season.save')}
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={clear}
                    >
                        {t('listing.departures.season.clear')}
                    </Button>
                </div>
                {message && <p role={message.ok ? 'status' : 'alert'}>{message.text}</p>}
            </form>
        </Section>
    );
}
