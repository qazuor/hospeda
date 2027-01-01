/**
 * @file BlockUnitsDialog.client.tsx
 * @description Marks one or several units of a complex or hotel as taken (HOS-55), all in one
 * request or none. A failed save keeps what the owner entered.
 */

import type { OwnerUnit } from '@repo/schemas';
import { type FormEvent, useId, useRef, useState } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { Checkbox, CheckboxGroup } from '@/components/account/ui/Checkbox';
import { Dialog } from '@/components/account/ui/Dialog';
import { Field } from '@/components/account/ui/Field';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import { unitOccupancyApi } from '@/lib/api/unit-occupancy-endpoints';
import { translateApiError } from '@/lib/api-errors';
import { nextDayKey } from '@/lib/calendar/occupancy-bar-layout';
import type { DateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { apiErrorToFieldErrors, type FieldErrors } from '@/lib/forms/field-errors';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { mayHaveHappened } from '../units/unit-write-outcome';
import styles from './unit-calendar-dialogs.module.css';
import { type CalendarUnits, describeTakenUnits, formatStayDates } from './unit-calendar-text';

const ROOT = 'accommodation-units.editor.calendar';
const STATUS_ROOT = 'accommodation-units.editor.status';
const COMMON_ROOT = 'host.properties.editor.calendar';

/** The same limit as the API. */
const MAX_NOTE_LENGTH = 500;

/** Props of {@link BlockUnitsDialog}. */
export interface BlockUnitsDialogProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The units on offer: the ones the calendar shows. */
    readonly calendar: CalendarUnits;
    /** The day it was opened from: the arrival to start with. */
    readonly dateKey: DateKey;
    readonly todayKey: DateKey;
    /** The nights were taken. Receives what to tell the owner. */
    readonly onSaved: (message: string) => void;
    /** The request failed: the calendar on screen may be old. */
    readonly onStale: () => void;
    readonly onClose: () => void;
}

/**
 * The form.
 *
 * @param props - See {@link BlockUnitsDialogProps}.
 */
export function BlockUnitsDialog({
    locale,
    accommodationId,
    calendar: { units, dormIds, words },
    dateKey,
    todayKey,
    onSaved,
    onStale,
    onClose
}: BlockUnitsDialogProps) {
    const { t } = createTranslations(locale);
    const formId = useId();
    const unitsRef = useRef<HTMLInputElement>(null);
    const fromRef = useRef<HTMLInputElement>(null);
    const toRef = useRef<HTMLInputElement>(null);
    const [chosen, setChosen] = useState<ReadonlySet<string>>(
        () => new Set(units.length === 1 ? units.map(({ id }) => id) : [])
    );
    const [from, setFrom] = useState(dateKey);
    const [to, setTo] = useState(() => nextDayKey(dateKey));
    const [note, setNote] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    /** State is late for two submits in a row. */
    const isSavingRef = useRef(false);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    const [errors, setErrors] = useState<readonly string[]>([]);
    // A unit deleted in another tab is not on offer after reading the calendar again.
    const unitIds = units.map(({ id }) => id).filter((id) => chosen.has(id));
    const isOnlyDorms = units.every(({ id }) => dormIds.has(id));

    /** Why the units or the dates cannot be sent. */
    function validate(): FieldErrors {
        const tell = (key: string): string => t(`${ROOT}.block.error.${key}`);
        return {
            ...(unitIds.length === 0 ? { unitIds: tell(`units.${words.gender}`) } : {}),
            ...(from ? (from < todayKey ? { from: tell('past') } : {}) : { from: tell('date') }),
            ...(to ? (from && to <= from ? { to: tell('order') } : {}) : { to: tell('date') })
        };
    }

    /** Shows the errors and takes the owner to the first field with one. */
    function showFieldErrors(next: FieldErrors): void {
        setFieldErrors(next);
        const first = next.unitIds ? unitsRef : next.from ? fromRef : next.to ? toRef : null;
        first?.current?.focus();
    }

    async function save(event: FormEvent): Promise<void> {
        event.preventDefault();
        if (isSavingRef.current) return;
        setErrors([]);
        const invalid = validate();
        showFieldErrors(invalid);
        if (Object.keys(invalid).length > 0) return;
        isSavingRef.current = true;
        setIsSaving(true);
        const result = await unitOccupancyApi.block({
            accommodationId,
            unitIds,
            from,
            to,
            note: note.trim() || null
        });
        isSavingRef.current = false;
        setIsSaving(false);
        const isMonthKnown = from.slice(0, 7) === to.slice(0, 7);
        if (result.ok) {
            onSaved(
                t(`${ROOT}.block.saved`, undefined, {
                    dates: formatStayDates({ from, to, locale, t })
                })
            );
            return;
        }
        const { error } = result;
        const refused = apiErrorToFieldErrors(error, t);
        const taken = describeTakenUnits({ error, isMonthKnown, dormIds, words, locale, t });
        if (Object.keys(refused).length > 0) {
            showFieldErrors(refused);
            setErrors([t(`${ROOT}.block.error.fields`)]);
        } else if (taken.length > 0) setErrors(taken);
        else if (mayHaveHappened(error)) setErrors([t(`${ROOT}.block.error.unconfirmed`)]);
        else setErrors([translateApiError({ error, t, fallback: t(`${ROOT}.block.error.save`) })]);
        onStale();
    }

    function toggle({ id, isOn }: { readonly id: string; readonly isOn: boolean }): void {
        setChosen((current) => {
            const next = new Set(current);
            if (isOn) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    /** What the owner should know about a unit before choosing it. */
    function describeUnit({ id, status, outOfService }: OwnerUnit): string | undefined {
        const state = outOfService
            ? t(`${STATUS_ROOT}.repair`)
            : status === 'STORED'
              ? t(`${STATUS_ROOT}.stored.${words.gender}`)
              : status === 'DRAFT'
                ? t(`${STATUS_ROOT}.draft`)
                : null;
        const help = dormIds.has(id) ? t(`${ROOT}.dorm.help`) : null;
        return [state && `${state}.`, help].filter(Boolean).join(' ') || undefined;
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !isSaving) onClose();
            }}
            title={t(`${ROOT}.block.${isOnlyDorms ? 'titleDorm' : `title.${words.gender}`}`)}
            locale={locale}
            size="sm"
            dismissible={!isSaving}
            footer={
                <>
                    <Button
                        variant="secondary"
                        size="lg"
                        disabled={isSaving}
                        onClick={onClose}
                    >
                        {t('account.ui.cancel')}
                    </Button>
                    <Button
                        type="submit"
                        form={formId}
                        size="lg"
                        loading={isSaving}
                        aria-disabled={isSaving || undefined}
                    >
                        {t(`${ROOT}.block.save`)}
                    </Button>
                </>
            }
        >
            <form
                id={formId}
                noValidate
                className={styles.content}
                onSubmit={(event) => void save(event)}
            >
                {errors.length > 0 ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {errors.map((line) => (
                            <p
                                key={line}
                                className={styles.errorLine}
                            >
                                {line}
                            </p>
                        ))}
                    </Alert>
                ) : null}
                <CheckboxGroup
                    legend={t(`${ROOT}.block.units`, undefined, { nouns: words.nouns })}
                    locale={locale}
                    error={fieldErrors.unitIds}
                >
                    {units.length > 1 ? (
                        <Checkbox
                            ref={unitsRef}
                            label={t(`${ROOT}.block.all.${words.gender}`)}
                            checked={unitIds.length === units.length}
                            indeterminate={unitIds.length > 0 && unitIds.length < units.length}
                            onChange={({ target: { checked } }) =>
                                setChosen(new Set(checked ? units.map(({ id }) => id) : []))
                            }
                        />
                    ) : null}
                    {units.map((unit) => (
                        <Checkbox
                            key={unit.id}
                            ref={units.length === 1 ? unitsRef : undefined}
                            label={unit.name}
                            description={describeUnit(unit)}
                            checked={chosen.has(unit.id)}
                            onChange={({ target: { checked } }) =>
                                toggle({ id: unit.id, isOn: checked })
                            }
                        />
                    ))}
                </CheckboxGroup>
                <div className={styles.dates}>
                    <Field
                        label={t(`${ROOT}.stay.arrive`)}
                        locale={locale}
                        error={fieldErrors.from}
                        required
                    >
                        <TextInput
                            ref={fromRef}
                            type="date"
                            min={todayKey}
                            value={from}
                            onChange={({ target: { value } }) => setFrom(value)}
                        />
                    </Field>
                    <Field
                        label={t(`${ROOT}.stay.leave`)}
                        locale={locale}
                        hint={t(`${ROOT}.block.leaveHint`)}
                        error={fieldErrors.to}
                        required
                    >
                        <TextInput
                            ref={toRef}
                            type="date"
                            min={from ? nextDayKey(from) : todayKey}
                            value={to}
                            onChange={({ target: { value } }) => setTo(value)}
                        />
                    </Field>
                </div>
                <Field
                    label={t(`${ROOT}.stay.note`)}
                    locale={locale}
                    error={fieldErrors.note}
                    optional
                >
                    <Textarea
                        rows={2}
                        limit={MAX_NOTE_LENGTH}
                        locale={locale}
                        placeholder={t(`${COMMON_ROOT}.notePlaceholder`)}
                        value={note}
                        onChange={({ target: { value } }) => setNote(value)}
                    />
                </Field>
            </form>
        </Dialog>
    );
}
