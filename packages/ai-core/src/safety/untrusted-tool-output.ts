/**
 * Delimiting of third-party text in tool results (HOS-2185 T-005, spec §6.2).
 *
 * Same envelope rule as `apps/api/src/mcp/tools/untrusted-data.ts` (HOS-2184
 * §6.6): text written by third parties (guests, reviewers) reaches the model
 * inside `<untrusted_data source="...">...</untrusted_data>`, and any opening
 * or closing envelope tag inside the text has its `<` escaped as `&lt;`, so
 * the content cannot close the envelope. The rule is copied here because
 * ai-core must not import apps code.
 *
 * @module ai-core/safety/untrusted-tool-output
 */

/** Tag name of the envelope. */
export const UNTRUSTED_TOOL_OUTPUT_TAG = 'untrusted_data';

/** Matches an opening or closing envelope tag, however it is spelled. */
const ENVELOPE_TAG_PATTERN = /<(\s*(?:\/\s*)?untrusted_data)/gi;

/** Input object for {@link wrapUntrustedToolOutput}. */
export interface WrapUntrustedToolOutputInput {
    /** The third-party text, verbatim. */
    readonly text: string;
    /**
     * Origin label for the `source` attribute. Characters outside
     * `[a-z0-9_:-]` are replaced by `_` so it cannot break the attribute.
     */
    readonly source: string;
}

/**
 * Wraps third-party text in the untrusted-data envelope, escaping any
 * envelope tag the text contains.
 *
 * @param input - The text and its source label
 * @returns The delimited text
 *
 * @example
 * ```ts
 * wrapUntrustedToolOutput({ text: 'Hola', source: 'tool:get_guest_message' });
 * // '<untrusted_data source="tool:get_guest_message">\nHola\n</untrusted_data>'
 * ```
 */
export function wrapUntrustedToolOutput(input: WrapUntrustedToolOutputInput): string {
    const source = input.source.toLowerCase().replace(/[^a-z0-9_:-]/g, '_');
    const text = input.text.replace(ENVELOPE_TAG_PATTERN, '&lt;$1');
    return `<${UNTRUSTED_TOOL_OUTPUT_TAG} source="${source}">\n${text}\n</${UNTRUSTED_TOOL_OUTPUT_TAG}>`;
}
