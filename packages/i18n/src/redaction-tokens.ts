/**
 * @file redaction-tokens.ts
 * @description The PII redaction markers of the AI chat (HOS-2320) and the text key of the
 * label of each one. It imports no catalogue, so browser code can use it.
 */

/** Marker emitted by the redactor mapped to its `common.redactedContact.*` key. */
const REDACTION_TOKEN_KEYS = {
    '[REDACTED_EMAIL]': 'common.redactedContact.email',
    '[REDACTED_PHONE]': 'common.redactedContact.phone',
    '[REDACTED_CARD]': 'common.redactedContact.card'
} as const;

/** Text key of the label of a redaction marker. */
export type RedactionLabelKey = (typeof REDACTION_TOKEN_KEYS)[keyof typeof REDACTION_TOKEN_KEYS];

const REDACTION_TOKEN_PATTERN = /\[REDACTED_(?:EMAIL|PHONE|CARD)\]/g;

/**
 * Replaces every redaction marker in `text` with the label the caller gives.
 *
 * @param input.text - Text that may contain `[REDACTED_*]` markers. Never mutated.
 * @param input.labelOf - Label for a text key; `undefined` leaves the marker as it is.
 * @returns `{ text }` the copy with labels (identical when nothing matched).
 */
export function replaceRedactionTokens(input: {
    readonly text: string;
    readonly labelOf: (key: RedactionLabelKey) => string | undefined;
}): { readonly text: string } {
    return {
        text: input.text.replace(
            REDACTION_TOKEN_PATTERN,
            (token) =>
                input.labelOf(REDACTION_TOKEN_KEYS[token as keyof typeof REDACTION_TOKEN_KEYS]) ??
                token
        )
    };
}
