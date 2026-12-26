/**
 * Validates what a create page is about to send, naming the fields it shows.
 */

import type { ZodSchema } from 'zod';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { unflattenValues } from '@/components/entity-form/utils/unflatten-values.utils';
import { validateFormWithZod } from '@/lib/validation/validate-form';
import { readFieldValueForSave } from './build-update-payload';

/** Input of {@link validateCreatePayload}. */
export interface ValidateCreatePayloadInput {
    /** The request body, after the page's own transform. */
    readonly payload: Record<string, unknown>;
    /** The live form values, keyed by field id. */
    readonly values: Readonly<Record<string, unknown>>;
    /** Sections on screen. */
    readonly sections: readonly SectionConfig[];
    /** Schema of the API body. Without it, the fields marked as required are checked. */
    readonly schema?: ZodSchema;
    readonly t: (key: string, params?: Record<string, unknown>) => string;
}

const isEmpty = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0);

/**
 * Validates a create body and returns its errors by field id.
 *
 * The API schema alone decides what is required: a field the form marks as
 * required but the API accepts empty is not an error.
 *
 * When a whole group is missing (`date`), Zod reports the group and not the
 * untouched field inside it (`date.start`). The group is then validated as an
 * empty object, so the error lands on a field the operator can see.
 *
 * @param input - Body, form values, sections, schema and translate function.
 * @returns Messages keyed by field id; empty when the body can be sent.
 */
export function validateCreatePayload({
    payload,
    values,
    sections,
    schema,
    t
}: ValidateCreatePayloadInput): Record<string, string> {
    const fields = sections.flatMap((section) => section.fields);
    const requiredMessage = (label?: string) => t('error.field.required', { field: label });

    if (!schema) {
        return Object.fromEntries(
            fields
                .filter(({ id, required }) => required && isEmpty(values[id]))
                .map(({ id, label }) => [id, requiredMessage(label)])
        );
    }

    let data = payload;
    let errors = validateFormWithZod({ schema, data, t });
    const missingGroups = new Map<string, string>();
    for (;;) {
        const groups = Object.entries(errors).filter(
            ([key]) =>
                !missingGroups.has(key) &&
                readFieldValueForSave(data, key) === undefined &&
                fields.some(({ id }) => id.startsWith(`${key}.`))
        );
        if (groups.length === 0) break;
        for (const [key, message] of groups) {
            missingGroups.set(key, message);
            data = unflattenValues({ ...data, [key]: {} });
        }
        errors = validateFormWithZod({ schema, data, t });
    }

    for (const [group, message] of missingGroups) {
        const inside = Object.keys(errors).filter((key) => key.startsWith(`${group}.`));
        // Never lose the refusal of the body that is really going to be sent.
        if (inside.length === 0) errors[group] ??= message;
        for (const key of inside) {
            const field = fields.find(({ id }) => id === key);
            if (field) errors[key] = requiredMessage(field.label);
        }
    }
    // Some API schemas give no message for an absent value, and Zod's own is in English.
    for (const { id, label } of fields) {
        if (isEmpty(values[id]) && errors[id]?.startsWith('Invalid input')) {
            errors[id] = requiredMessage(label);
        }
    }
    return errors;
}
