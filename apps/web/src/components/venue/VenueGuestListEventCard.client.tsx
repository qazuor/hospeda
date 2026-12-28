/**
 * @file VenueGuestListEventCard.client.tsx
 * @description Owner panel card of ONE agenda event's guest list (HOS-2274):
 * the on/off switch, the configuration (capacity, closing offset, companions
 * ceiling, open flag), the table of a date with check-in / no-show / cancel, the
 * internal no-show counter and the CSV export.
 *
 * ## States
 *
 * - `none`: the event has no list (the read answered 404). Editable owners see
 *   the switch off; a read-only owner (the plan lost `venue_guest_list`) sees
 *   nothing at all, because there is nothing to read.
 * - `ready`: a list exists. A read-only owner sees the table and the export but
 *   no form and no switch: after a downgrade the owner "cannot open new lists or
 *   raise the capacity" (spec 6.4), while marking attendance stays allowed.
 * - Plan limit: the capacity is checked by the API against
 *   `max_venue_guest_list_size`; a `LIMIT_REACHED` answer is turned into the
 *   shared limit message rather than a generic failure.
 */

import type { VenueGuestListMarkAction, VenueGuestListView } from '@repo/schemas';
import {
    VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS,
    VENUE_GUEST_LIST_MAX_CLOSE_OFFSET_MINUTES,
    VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING
} from '@repo/schemas';
import type { JSX } from 'react';
import { useCallback, useEffect, useId, useState } from 'react';
import {
    Alert,
    Button,
    Field,
    Select,
    Switch,
    TextInput,
    useConfirm
} from '@/components/account/ui';
import { LimitAddonOfferAlert } from '@/components/billing/LimitAddonOfferAlert.client';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { VenueEventRow } from '@/lib/venue/venue-event-draft';
import { formatEventDay } from '@/lib/venue/venue-event-draft';
import {
    downloadGuestListCsv,
    type GuestListEventShape,
    upcomingGuestListDates,
    venueGuestListApi,
    venueToday
} from '@/lib/venue/venue-guest-list';
import styles from './VenueGuestListManager.module.css';
import { VenueGuestListTable } from './VenueGuestListTable.client';

type ViewState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'none' }
    | { readonly kind: 'ready'; readonly view: VenueGuestListView };

interface FormState {
    readonly capacity: string;
    readonly closesBefore: string;
    readonly maxCompanions: string;
    readonly isOpen: boolean;
}

const EMPTY_FORM: FormState = {
    capacity: '',
    closesBefore: '0',
    maxCompanions: String(VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS),
    isOpen: true
};

/** Props for {@link VenueGuestListEventCard}. */
export interface VenueGuestListEventCardProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly event: VenueEventRow;
    /** Localized weekday names, Sunday first (resolved by the page). */
    readonly weekdayLabels: readonly string[];
    /** The plan lost the entitlement: view, mark and export only. */
    readonly readOnly: boolean;
}

/** Parses a non-negative integer field; `null` when it is not one. */
function parseWhole({ value }: { readonly value: string }): number | null {
    if (!/^\d+$/.test(value.trim())) return null;
    return Number.parseInt(value.trim(), 10);
}

/**
 * Card of one event's guest list.
 *
 * @param props - See {@link VenueGuestListEventCardProps}.
 */
export function VenueGuestListEventCard({
    listingId,
    locale,
    event,
    weekdayLabels,
    readOnly
}: VenueGuestListEventCardProps): JSX.Element | null {
    const { t } = createTranslations(locale);
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    const idBase = useId();
    const [dates, setDates] = useState<readonly string[]>([]);
    const [date, setDate] = useState<string | null>(null);
    const [state, setState] = useState<ViewState>({ kind: 'loading' });
    const [enabled, setEnabled] = useState(false);
    const [form, setForm] = useState<FormState>(EMPTY_FORM);
    const [message, setMessage] = useState<{
        readonly tone: 'info' | 'danger';
        readonly text: string;
    } | null>(null);
    // The `details` of a `LIMIT_REACHED` answer: the plan message plus the catalog add-on that raises it.
    const [limitDetails, setLimitDetails] = useState<unknown>(null);
    const [saving, setSaving] = useState(false);
    const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
    const [exporting, setExporting] = useState(false);

    // The clock is read after mount (SSR has no "today" for an owner island either).
    useEffect(() => {
        const shape: GuestListEventShape = {
            recurrence: event.recurrence,
            date: event.date,
            weekday: event.weekday
        };
        const upcoming = upcomingGuestListDates({ event: shape, today: venueToday() });
        setDates(upcoming);
        setDate(upcoming[0] ?? event.date);
    }, [event.recurrence, event.date, event.weekday]);

    const load = useCallback(async () => {
        if (date === null) return;
        const result = await venueGuestListApi.getOwnerView({
            listingId,
            eventId: event.id,
            date
        });
        if (result.ok) {
            setState({ kind: 'ready', view: result.data });
            setEnabled(true);
            setForm({
                capacity: String(result.data.config.capacity),
                closesBefore: String(result.data.config.closesBeforeStartMinutes),
                maxCompanions: String(result.data.config.maxCompanions),
                isOpen: result.data.config.isOpen
            });
            return;
        }
        setState(result.error.status === 404 ? { kind: 'none' } : { kind: 'error' });
    }, [date, event.id, listingId]);

    useEffect(() => {
        void load();
    }, [load]);

    const save = useCallback(async () => {
        const capacity = parseWhole({ value: form.capacity });
        const closesBefore = parseWhole({ value: form.closesBefore });
        const maxCompanions = parseWhole({ value: form.maxCompanions });
        if (capacity === null || capacity < 1) {
            setMessage({
                tone: 'danger',
                text: t(
                    'venue.guestList.owner.invalidCapacity',
                    'El cupo tiene que ser un número entero mayor que cero.'
                )
            });
            return;
        }
        setSaving(true);
        setMessage(null);
        setLimitDetails(null);
        const result = await venueGuestListApi.saveConfig({
            listingId,
            eventId: event.id,
            config: {
                capacity,
                closesBeforeStartMinutes: closesBefore ?? 0,
                maxCompanions: maxCompanions ?? VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS,
                isOpen: form.isOpen
            }
        });
        setSaving(false);
        if (result.ok) {
            setMessage({ tone: 'info', text: t('venue.guestList.owner.saved', 'Lista guardada.') });
            await load();
            return;
        }
        if (result.error.code === 'LIMIT_REACHED') {
            setMessage(null);
            setLimitDetails(result.error.details ?? {});
            return;
        }
        setMessage({
            tone: 'danger',
            text: t('venue.guestList.owner.saveError', 'No pudimos guardar la lista.')
        });
    }, [event.id, form, listingId, load, t]);

    const disable = useCallback(async () => {
        await askConfirm({
            title: t('venue.guestList.owner.disableTitle', 'Desactivar la lista'),
            description: t(
                'venue.guestList.owner.disableMessage',
                'Se cancelan las reservas activas y avisamos por email a cada persona. Esta acción no se puede deshacer.'
            ),
            confirmLabel: t('venue.guestList.owner.disableConfirm', 'Desactivar y avisar'),
            onConfirm: async () => {
                const result = await venueGuestListApi.closeList({
                    listingId,
                    eventId: event.id
                });
                if (!result.ok) {
                    throw new Error(
                        t('venue.guestList.owner.saveError', 'No pudimos guardar la lista.')
                    );
                }
                setState({ kind: 'none' });
                setEnabled(false);
                setForm(EMPTY_FORM);
                setMessage({
                    tone: 'info',
                    text: t('venue.guestList.owner.disabled', 'Lista desactivada.')
                });
            }
        });
    }, [askConfirm, event.id, listingId, t]);

    const mark = useCallback(
        async ({
            entryId,
            action
        }: {
            readonly entryId: string;
            readonly action: VenueGuestListMarkAction;
        }) => {
            setBusyEntryId(entryId);
            setMessage(null);
            const result = await venueGuestListApi.markEntry({ listingId, entryId, action });
            setBusyEntryId(null);
            if (!result.ok) {
                setMessage({
                    tone: 'danger',
                    text: translateApiError({
                        error: result.error,
                        locale,
                        fallback: t(
                            'venue.guestList.owner.actionError',
                            'No pudimos actualizar la reserva.'
                        )
                    })
                });
            }
            await load();
        },
        [listingId, load, locale, t]
    );

    const exportCsv = useCallback(async () => {
        if (date === null) return;
        setExporting(true);
        const ok = await downloadGuestListCsv({ listingId, eventId: event.id, date });
        setExporting(false);
        if (!ok) {
            setMessage({
                tone: 'danger',
                text: t('venue.guestList.owner.exportError', 'No pudimos exportar la lista.')
            });
        }
    }, [date, event.id, listingId, t]);

    // A read-only owner with no list has nothing to see.
    if (readOnly && state.kind !== 'ready') return null;

    const when =
        event.recurrence === 'weekly' && event.weekday !== null
            ? (weekdayLabels[event.weekday] ?? '')
            : event.date
              ? formatEventDay({ date: event.date, locale })
              : '';
    const showConfig = !readOnly && (enabled || state.kind === 'ready');
    const ready = state.kind === 'ready' ? state.view : null;

    return (
        <div
            className={styles.card}
            data-testid="guest-list-event-card"
            data-event-id={event.id}
        >
            <div className={styles.cardHeader}>
                <div>
                    <p className={styles.eventTitle}>{event.title}</p>
                    <p className={styles.muted}>
                        {when}, {event.startTime}
                    </p>
                </div>
                {readOnly ? null : (
                    <div className={styles.toggle}>
                        <span id={`${idBase}-toggle`}>
                            {t(
                                'venue.guestList.owner.toggle',
                                'Lista de invitados para este evento'
                            )}
                        </span>
                        <Switch
                            aria-labelledby={`${idBase}-toggle`}
                            checked={enabled}
                            disabled={state.kind === 'loading' || saving}
                            onCheckedChange={(next) => {
                                if (next) {
                                    setEnabled(true);
                                    return;
                                }
                                if (state.kind === 'ready') void disable();
                                else setEnabled(false);
                            }}
                        />
                    </div>
                )}
            </div>

            {state.kind === 'error' ? (
                <Alert
                    tone="danger"
                    locale={locale}
                >
                    {t(
                        'venue.guestList.owner.loadError',
                        'No pudimos cargar la lista de invitados.'
                    )}
                </Alert>
            ) : null}

            {showConfig ? (
                <form
                    className={styles.form}
                    onSubmit={(submitEvent) => {
                        submitEvent.preventDefault();
                        void save();
                    }}
                >
                    <Field
                        label={t('venue.guestList.owner.capacity', 'Cupo (personas)')}
                        hint={t(
                            'venue.guestList.owner.capacityHelp',
                            'Cuenta personas, no reservas. En un evento semanal el cupo vale por fecha.'
                        )}
                        locale={locale}
                        required
                    >
                        <TextInput
                            inputMode="numeric"
                            value={form.capacity}
                            onChange={(changeEvent) =>
                                setForm({ ...form, capacity: changeEvent.target.value })
                            }
                        />
                    </Field>
                    <Field
                        label={t(
                            'venue.guestList.owner.closesBefore',
                            'Cerrar la lista (minutos antes del comienzo)'
                        )}
                        locale={locale}
                    >
                        <TextInput
                            inputMode="numeric"
                            max={VENUE_GUEST_LIST_MAX_CLOSE_OFFSET_MINUTES}
                            value={form.closesBefore}
                            onChange={(changeEvent) =>
                                setForm({ ...form, closesBefore: changeEvent.target.value })
                            }
                        />
                    </Field>
                    <Field
                        label={t(
                            'venue.guestList.owner.maxCompanions',
                            'Máximo de acompañantes por persona'
                        )}
                        locale={locale}
                    >
                        <TextInput
                            inputMode="numeric"
                            max={VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING}
                            value={form.maxCompanions}
                            onChange={(changeEvent) =>
                                setForm({ ...form, maxCompanions: changeEvent.target.value })
                            }
                        />
                    </Field>
                    <div className={styles.toggle}>
                        <span id={`${idBase}-open`}>
                            {t('venue.guestList.owner.isOpen', 'Lista abierta')}
                        </span>
                        <Switch
                            aria-labelledby={`${idBase}-open`}
                            checked={form.isOpen}
                            onCheckedChange={(next) => setForm({ ...form, isOpen: next })}
                        />
                    </div>
                    <div className={styles.actions}>
                        <Button
                            type="submit"
                            loading={saving}
                        >
                            {saving
                                ? t('venue.guestList.owner.saving', 'Guardando…')
                                : t('venue.guestList.owner.save', 'Guardar lista')}
                        </Button>
                    </div>
                </form>
            ) : null}

            {ready ? (
                <div className={styles.listBlock}>
                    {dates.length > 1 ? (
                        <Field
                            label={t('venue.guestList.owner.dateLabel', 'Fecha')}
                            locale={locale}
                        >
                            <Select
                                value={date ?? ''}
                                onChange={(changeEvent) => setDate(changeEvent.target.value)}
                            >
                                {dates.map((value) => {
                                    const [year, month, day] = value.split('-').map(Number);
                                    return (
                                        <option
                                            key={value}
                                            value={value}
                                        >
                                            {formatDate({
                                                date: new Date(
                                                    year ?? 1970,
                                                    (month ?? 1) - 1,
                                                    day ?? 1
                                                ),
                                                locale,
                                                options: {
                                                    weekday: 'short',
                                                    day: 'numeric',
                                                    month: 'long'
                                                }
                                            })}
                                        </option>
                                    );
                                })}
                            </Select>
                        </Field>
                    ) : null}
                    <VenueGuestListTable
                        rows={ready.rows}
                        date={ready.date}
                        locale={locale}
                        busyEntryId={busyEntryId}
                        onAction={(input) => void mark(input)}
                    />
                    <p className={styles.muted}>
                        {t(
                            'venue.guestList.owner.noShowCount',
                            'Ausencias registradas en tu local: {{count}}. Solo las ves vos.',
                            { count: ready.noShowCount }
                        )}
                    </p>
                    <div className={styles.actions}>
                        <Button
                            variant="secondary"
                            loading={exporting}
                            onClick={() => void exportCsv()}
                        >
                            {exporting
                                ? t('venue.guestList.owner.exporting', 'Exportando…')
                                : t('venue.guestList.owner.exportCsv', 'Exportar CSV')}
                        </Button>
                    </div>
                </div>
            ) : null}

            {limitDetails ? (
                <LimitAddonOfferAlert
                    locale={locale}
                    vertical="venue"
                    tone="danger"
                    details={limitDetails}
                />
            ) : null}
            {message ? (
                <Alert
                    tone={message.tone === 'danger' ? 'danger' : 'info'}
                    locale={locale}
                >
                    {message.text}
                </Alert>
            ) : null}
            {confirmDialog}
        </div>
    );
}
