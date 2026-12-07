/**
 * Names an opening-hours change in a write preview (HOS-2897).
 *
 * The generic value walker caps nesting at three levels and twelve values, and a
 * week of opening hours is `days > day > shifts > shift > open` over seven days,
 * so it always refused ("a field is not nameable"). This module validates the
 * block against the real schema and renders one human line per day. Times are
 * `HH:mm` by schema, so they are safe to show inline. Free text (`notes`,
 * `notesI18n`) still goes through the exact-value walker.
 *
 * @module whatsapp/agent/write-preview-opening-hours
 */

import { OpeningHoursSchema } from '@repo/schemas';
import { collectPreviewValues, type PreviewValue } from './write-preview-values';

/** Spanish day names, in week order, keyed by the schema's day keys. */
const DAY_LABELS = [
    ['mon', 'lunes'],
    ['tue', 'martes'],
    ['wed', 'miércoles'],
    ['thu', 'jueves'],
    ['fri', 'viernes'],
    ['sat', 'sábado'],
    ['sun', 'domingo']
] as const;

/** A timezone is shown only when it looks like an IANA identifier; otherwise the preview is refused. */
const SAFE_TIMEZONE = /^[A-Za-z]+(?:\/[A-Za-z_+-]+){0,2}$/;

/**
 * Renders an `openingHours` value as preview values.
 *
 * @param input - The field label and the model-supplied value.
 * @returns The values to show, or `null` when the value is not a valid opening-hours block.
 */
export function describeOpeningHours(input: {
    readonly label: string;
    readonly value: unknown;
}): PreviewValue[] | null {
    const { label, value } = input;
    if (value === null) return [{ label, inline: '(vacío)' }];
    const parsed = OpeningHoursSchema.safeParse(value);
    if (!parsed.success) return null;
    const { days, timezone, notes, notesI18n } = parsed.data;
    // Fail closed: a closed day that still carries shifts would show as "cerrado"
    // while storing the shifts. The schema allows it, so the preview must not.
    if (DAY_LABELS.some(([key]) => days[key].closed && days[key].shifts.length > 0)) return null;
    const out: PreviewValue[] = DAY_LABELS.map(([key, name]) => {
        const day = days[key];
        const inline =
            day.closed || day.shifts.length === 0
                ? 'cerrado'
                : day.shifts.map((shift) => `${shift.open}–${shift.close}`).join(' y ');
        return { label: `${label} › ${name}`, inline };
    });
    // Fail closed: every field the owner confirms must be visible in the preview.
    if (!SAFE_TIMEZONE.test(timezone)) return null;
    out.push({ label: `${label} › zona horaria`, inline: timezone });
    for (const [name, text] of [
        ['notas', notes],
        ['notas (idiomas)', notesI18n]
    ] as const) {
        if (text === undefined) continue;
        const collected = collectPreviewValues({ label: `${label} › ${name}`, value: text });
        if (collected === null) return null;
        out.push(...collected);
    }
    return out;
}
