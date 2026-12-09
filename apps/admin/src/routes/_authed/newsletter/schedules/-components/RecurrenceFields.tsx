import {
    NewsletterScheduleFrequencyEnum as Frequency,
    type NewsletterSchedule
} from '@repo/schemas';
import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { useTranslations } from '@/hooks/use-translations';
import { boundaryInput, boundaryValue, scheduleKey } from './schedule-ui';

/** Draft input for the recurrence and lifecycle limits fieldset. */
export type RecurrenceDraft = Readonly<{
    frequency: Frequency;
    time: string;
    weekday: number;
    monthDay: number;
    endsAt: string;
    maxEditions: string;
}>;

/** Initialize form data from the flattened schedule projection. */
export function recurrenceDraft({
    schedule
}: Readonly<{ schedule?: NewsletterSchedule }>): RecurrenceDraft {
    const minutes = schedule?.timeOfDayMinutes ?? 540;
    return {
        frequency: schedule?.frequency ?? Frequency.WEEKLY,
        time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
        weekday: schedule?.weekday ?? 1,
        monthDay: schedule?.dayOfMonth ?? 1,
        endsAt: boundaryInput({ instant: schedule?.endsAt }),
        maxEditions: String(schedule?.maxEditions ?? '')
    };
}

/** Serialize the selected recurrence branch without irrelevant weekday fields. */
export function recurrencePayload({ value }: Readonly<{ value: RecurrenceDraft }>) {
    const [hours, minutes] = value.time.split(':').map(Number);
    return {
        recurrence: {
            frequency: value.frequency,
            timeOfDayMinutes: (hours ?? Number.NaN) * 60 + (minutes ?? Number.NaN),
            ...(value.frequency === Frequency.WEEKLY ? { weekday: value.weekday } : {}),
            ...(value.frequency === Frequency.MONTHLY ? { dayOfMonth: value.monthDay } : {})
        },
        endsAt: boundaryValue({ value: value.endsAt }),
        maxEditions: value.maxEditions ? Number(value.maxEditions) : null
    };
}

/** Frequency, local time and lifecycle inputs, also rendered for view-only operators. */
export function RecurrenceFields({
    value,
    onChange,
    disabled
}: Readonly<{
    value: RecurrenceDraft;
    onChange: (next: RecurrenceDraft) => void;
    disabled: boolean;
}>) {
    const { t, locale } = useTranslations();
    const id = useId();
    return (
        <fieldset
            disabled={disabled}
            className="grid gap-3 rounded-md border p-4 sm:grid-cols-2"
        >
            <legend className="px-2 font-semibold">{t(`${scheduleKey}.recurrence`)}</legend>
            <label className="grid gap-1 text-sm">
                {t(`${scheduleKey}.frequencyLabel`)}
                <select
                    className="h-9 rounded-md border bg-background px-3"
                    value={value.frequency}
                    onChange={(e) => {
                        const frequency = Object.values(Frequency).find(
                            (item) => item === e.target.value
                        );
                        if (frequency) onChange({ ...value, frequency });
                    }}
                >
                    {Object.values(Frequency).map((frequency) => (
                        <option
                            key={frequency}
                            value={frequency}
                        >
                            {t(`${scheduleKey}.frequency.${frequency}`)}
                        </option>
                    ))}
                </select>
            </label>
            {value.frequency === Frequency.WEEKLY && (
                <label className="grid gap-1 text-sm">
                    {t(`${scheduleKey}.weekday`)}
                    <select
                        className="h-9 rounded-md border bg-background px-3"
                        value={value.weekday}
                        onChange={(e) => onChange({ ...value, weekday: Number(e.target.value) })}
                    >
                        {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                            <option
                                key={day}
                                value={day}
                            >
                                {new Intl.DateTimeFormat(locale, {
                                    weekday: 'long',
                                    timeZone: 'UTC'
                                }).format(new Date(Date.UTC(2024, 0, day)))}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {value.frequency === Frequency.MONTHLY && (
                <label
                    htmlFor={`${id}-month-day`}
                    className="grid gap-1 text-sm"
                >
                    {t(`${scheduleKey}.monthDay`)}
                    <Input
                        id={`${id}-month-day`}
                        type="number"
                        min={1}
                        max={28}
                        required
                        value={value.monthDay}
                        onChange={(e) => onChange({ ...value, monthDay: e.target.valueAsNumber })}
                    />
                </label>
            )}
            <label
                htmlFor={`${id}-time`}
                className="grid gap-1 text-sm"
            >
                {t(`${scheduleKey}.time`)}
                <Input
                    id={`${id}-time`}
                    type="time"
                    required
                    value={value.time}
                    onChange={(e) => onChange({ ...value, time: e.target.value })}
                />
            </label>
            <label
                htmlFor={`${id}-ends`}
                className="grid gap-1 text-sm"
            >
                {t(`${scheduleKey}.endsAt`)}
                <Input
                    id={`${id}-ends`}
                    type="datetime-local"
                    value={value.endsAt}
                    onChange={(e) => onChange({ ...value, endsAt: e.target.value })}
                />
            </label>
            <label
                htmlFor={`${id}-max`}
                className="grid gap-1 text-sm"
            >
                {t(`${scheduleKey}.maxEditions`)}
                <Input
                    id={`${id}-max`}
                    type="number"
                    min={1}
                    value={value.maxEditions}
                    onChange={(e) => onChange({ ...value, maxEditions: e.target.value })}
                />
            </label>
        </fieldset>
    );
}
