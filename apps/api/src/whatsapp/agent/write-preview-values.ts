/**
 * Renders the model-supplied values of a write preview without letting them
 * forge the frame (HOS-2185 T-035, security review).
 *
 * Every string a model sends is attacker-controlled once it has read third-party
 * text, so a string NEVER goes inline in the frame: it is its own message (an
 * "exact value"), and the frame only says "(mensaje N de M, a continuación)".
 * Numbers and booleans are rendered from their typed value. Objects are walked
 * field by field (never `JSON.stringify`), and every field name that reaches the
 * frame goes through `sanitizeDisplayText`. Anything else, or too much of it,
 * makes the preview refuse.
 *
 * @module whatsapp/agent/write-preview-values
 */

import { sanitizeDisplayText } from './display-text';

/** Most values a single preview may show. */
export const MAX_PREVIEW_VALUES = 12;

/** Most exact-value messages a single preview may need. */
export const MAX_EXACT_VALUE_MESSAGES = 8;

/** Deepest object nesting rendered. */
const MAX_VALUE_DEPTH = 3;

/** Longest field name shown in the frame. */
const FIELD_NAME_MAX_LENGTH = 30;

/** Separator between a field and its sub-field in a label. */
const LABEL_SEPARATOR = ' › ';

/** One value of a preview: shown inline in the frame, or as an exact message. */
export type PreviewValue =
    | { readonly label: string; readonly inline: string }
    | { readonly label: string; readonly exact: string };

/** The frame lines and the exact messages of a set of values. */
export interface RenderedPreviewValues {
    /** One line per value, ready for the frame. */
    readonly lines: readonly string[];
    /** The exact texts, in the order the lines announce them. */
    readonly exactTexts: readonly string[];
}

/** Collects values; `null` means "cannot be shown safely": the preview is refused. */
export function collectPreviewValues(input: {
    readonly label: string;
    readonly value: unknown;
    readonly depth?: number;
}): PreviewValue[] | null {
    const { label, value } = input;
    const depth = input.depth ?? 0;
    if (typeof value === 'string') {
        return value.trim().length === 0
            ? [{ label, inline: '(vacío)' }]
            : [{ label, exact: value }];
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? [{ label, inline: String(value) }] : null;
    }
    if (typeof value === 'boolean') return [{ label, inline: value ? 'sí' : 'no' }];
    if (value === null) return [{ label, inline: '(vacío)' }];
    if (depth >= MAX_VALUE_DEPTH) return null;
    if (Array.isArray(value)) {
        if (value.length === 0) return [{ label, inline: '(vacío)' }];
        const out: PreviewValue[] = [];
        for (const [index, item] of value.entries()) {
            const nested = collectPreviewValues({
                label: `${label} ${index + 1}`,
                value: item,
                depth: depth + 1
            });
            if (nested === null) return null;
            out.push(...nested);
        }
        return out;
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (entries.length === 0) return [{ label, inline: '(vacío)' }];
        const out: PreviewValue[] = [];
        for (const [key, item] of entries) {
            const name = sanitizeDisplayText({ text: key, maxLength: FIELD_NAME_MAX_LENGTH });
            if (name.length === 0) return null;
            const nested = collectPreviewValues({
                label: `${label}${LABEL_SEPARATOR}${name}`,
                value: item,
                depth: depth + 1
            });
            if (nested === null) return null;
            out.push(...nested);
        }
        return out;
    }
    return null;
}

/**
 * Turns collected values into frame lines and exact messages. Strings are
 * announced as `label: (mensaje siguiente)` or `label: (mensaje N de M, a
 * continuación)`.
 *
 * @param input - The collected values.
 * @returns The lines and exact texts, or `null` when there are too many values or messages.
 */
export function renderPreviewValues(input: {
    readonly values: readonly PreviewValue[];
}): RenderedPreviewValues | null {
    const { values } = input;
    const exactTexts = values.flatMap((value) => ('exact' in value ? [value.exact] : []));
    if (values.length > MAX_PREVIEW_VALUES || exactTexts.length > MAX_EXACT_VALUE_MESSAGES) {
        return null;
    }
    let position = 0;
    const lines = values.map((value) => {
        if ('inline' in value) return `${value.label}: ${value.inline}`;
        position += 1;
        const where =
            exactTexts.length === 1
                ? 'mensaje siguiente'
                : `mensaje ${position} de ${exactTexts.length}, a continuación`;
        return `${value.label}: (${where})`;
    });
    return { lines, exactTexts };
}
