import type { ZodType } from 'zod';

/** A UTF-16 surrogate without its pair. With the `u` flag a full pair never matches. */
const LONE_SURROGATE = /\p{Surrogate}/u;

/** Whether one string can be stored as it is. */
const isStorableString = (text: string): boolean =>
    !text.includes('\u0000') && !LONE_SURROGATE.test(text);

/**
 * Whether PostgreSQL can store every string of a value unchanged. It refuses a
 * NUL, and a lone surrogate has no UTF-8 form: `jsonb` refuses it, and `text`
 * keeps U+FFFD in its place.
 *
 * It walks arrays and objects, keys included, without recursion, so a deeply
 * nested document cannot exhaust the stack.
 *
 * @param value - A string, or any JSON value that holds strings
 * @returns `false` when some string cannot be stored as it is
 */
export function isStorableText(value: unknown): boolean {
    const pending: unknown[] = [value];
    while (pending.length > 0) {
        const current = pending.pop();
        if (typeof current === 'string') {
            if (!isStorableString(current)) return false;
        } else if (Array.isArray(current)) {
            for (const item of current) pending.push(item);
        } else if (current !== null && typeof current === 'object') {
            for (const [key, item] of Object.entries(current)) pending.push(key, item);
        }
    }
    return true;
}

/**
 * Refuses text that PostgreSQL cannot store, so it answers 400 instead of
 * failing the write. The one validator for free text and TipTap documents.
 *
 * @param schema - The schema of the text or the document
 * @returns The same schema with the check added
 */
export function storableText<Schema extends ZodType>(schema: Schema): Schema {
    return schema.refine(isStorableText, { message: 'zodError.common.text.unstorable' });
}
