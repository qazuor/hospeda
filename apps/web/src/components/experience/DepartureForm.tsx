/**
 * @file DepartureForm.tsx
 * @description The create and edit form of one departure (HOS-1040). A departure
 * that already started only takes new notes and another guide, so date, seats
 * and status are locked.
 *
 * @module components/experience/DepartureForm
 */

import type { ExperienceGuide } from '@repo/schemas';
import { type FormEvent, useEffect, useRef } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Select } from '@/components/account/ui/Select';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import type { DepartureValues } from '@/lib/experience/departure-view';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './ExperienceDepartures.module.css';

/** Props of {@link DepartureForm}. */
export interface DepartureFormProps {
    readonly locale: SupportedLocale;
    /** The departure being edited, `null` when creating. */
    readonly departure: DepartureValues | null;
    /** The departure already started. */
    readonly started: boolean;
    readonly guides: readonly ExperienceGuide[];
    readonly guidesHref: string;
    readonly busy: boolean;
    readonly onSubmit: (values: DepartureValues) => void;
    readonly onClose: () => void;
}

/** Argentina local `YYYY-MM-DDTHH:mm` of an instant, for a datetime-local input. */
const toLocalInput = (iso: string) =>
    new Date(Date.parse(iso) - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);

/**
 * Renders the form, scrolls it into view and focuses its first editable field.
 *
 * @param props - See {@link DepartureFormProps}.
 */
export function DepartureForm({
    locale,
    departure,
    started,
    guides,
    guidesHref,
    busy,
    onSubmit,
    onClose
}: DepartureFormProps) {
    const { t } = createTranslations(locale);
    const formRef = useRef<HTMLFormElement>(null);

    useEffect(() => {
        const form = formRef.current;
        if (!form) return;
        form.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        form.querySelector<HTMLElement>(
            'input:not(:disabled), select:not(:disabled), textarea'
        )?.focus({ preventScroll: true });
    }, []);

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        // Disabled controls are not in the form data: a started departure keeps its own.
        const startsAtInput = data.get('startsAt');
        const capacity = data.get('capacity');
        const status = started && departure ? departure.status : data.get('status');
        if (status !== 'SCHEDULED' && status !== 'FULL' && status !== 'CANCELLED') return;
        const startsAt =
            started && departure
                ? departure.startsAt
                : // Listings are in Argentina; the machine timezone stays out of the input.
                  new Date(`${startsAtInput}:00-03:00`).toISOString();
        onSubmit({
            startsAt,
            capacity:
                started && departure ? departure.capacity : capacity ? Number(capacity) : null,
            status,
            notes: String(data.get('notes') ?? '').trim() || null,
            guideId: String(data.get('guideId') ?? '') || null
        });
    }

    return (
        <form
            ref={formRef}
            className={styles.form}
            onSubmit={submit}
        >
            {started && <p className={styles.hint}>{t('listing.departures.pastReadOnly')}</p>}
            <div className={styles.fieldPair}>
                <Field
                    locale={locale}
                    idParts={{ prefix: 'departure', name: 'startsAt' }}
                    label={t('listing.departures.dateTime')}
                    required
                >
                    <TextInput
                        name="startsAt"
                        type="datetime-local"
                        disabled={started}
                        defaultValue={departure ? toLocalInput(departure.startsAt) : ''}
                    />
                </Field>
                <Field
                    locale={locale}
                    idParts={{ prefix: 'departure', name: 'capacity' }}
                    label={t('listing.departures.capacity')}
                >
                    <TextInput
                        name="capacity"
                        type="number"
                        min={1}
                        max={2147483647}
                        disabled={started}
                        defaultValue={departure?.capacity ?? ''}
                    />
                </Field>
            </div>
            <div className={styles.fieldPair}>
                <Field
                    locale={locale}
                    idParts={{ prefix: 'departure', name: 'status' }}
                    label={t('listing.departures.status')}
                >
                    <Select
                        name="status"
                        disabled={started}
                        defaultValue={departure?.status ?? 'SCHEDULED'}
                    >
                        <option value="SCHEDULED">{t('listing.departures.scheduled')}</option>
                        <option value="FULL">{t('listing.departures.full')}</option>
                        <option value="CANCELLED">{t('listing.departures.cancelled')}</option>
                    </Select>
                </Field>
                <Field
                    locale={locale}
                    idParts={{ prefix: 'departure', name: 'guideId' }}
                    label={t('listing.departures.guide.label')}
                    hint={<a href={guidesHref}>{t('listing.departures.guide.manage')}</a>}
                >
                    <Select
                        name="guideId"
                        key={guides.length}
                        defaultValue={departure?.guideId ?? ''}
                    >
                        <option value="">{t('listing.departures.guide.none')}</option>
                        {guides.map((guide) => (
                            <option
                                key={guide.id}
                                value={guide.id}
                            >
                                {guide.name}
                            </option>
                        ))}
                    </Select>
                </Field>
            </div>
            <Field
                locale={locale}
                idParts={{ prefix: 'departure', name: 'notes' }}
                label={t('listing.departures.notes')}
            >
                <Textarea
                    name="notes"
                    rows={3}
                    limit={300}
                    locale={locale}
                    defaultValue={departure?.notes ?? ''}
                />
            </Field>
            <div className={styles.actions}>
                <Button
                    type="submit"
                    disabled={busy}
                >
                    {t('listing.departures.save')}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={onClose}
                >
                    {t('listing.departures.close')}
                </Button>
            </div>
        </form>
    );
}
