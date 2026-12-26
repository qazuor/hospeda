/**
 * @module entities/commercial-proposal/win-ansi-printable
 *
 * The PDF of a proposal is drawn with a standard font, which only encodes
 * WinAnsi (Windows-1252). Anything else would reach the customer as `?`, so the
 * form, the service and the settings refuse it first (HOS-3250).
 */

/** The 27 printable characters Windows-1252 adds on top of Latin-1 (0x80-0x9F). */
const WINDOWS_1252_EXTRAS: ReadonlySet<string> = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/** Printable Latin-1 ranges, plus the line break. */
function isLatin1Printable(codePoint: number): boolean {
    return (
        codePoint === 0x0a ||
        (codePoint >= 0x20 && codePoint <= 0x7e) ||
        (codePoint >= 0xa0 && codePoint <= 0xff)
    );
}

/**
 * Whether every character of a text can be printed on a proposal PDF: printable
 * Latin-1, the Windows-1252 extras and the line break.
 *
 * Deliberately NOT a Zod refinement of the HTTP bodies: the service answers with
 * the reason `PROPOSAL_TEXT_NOT_PRINTABLE`, which a Zod error cannot carry.
 *
 * @param input.text - The text to check
 * @returns `false` when at least one character cannot be printed
 */
export function isWinAnsiPrintable({ text }: { readonly text: string }): boolean {
    for (const character of text) {
        const codePoint = character.codePointAt(0) ?? 0;
        if (!isLatin1Printable(codePoint) && !WINDOWS_1252_EXTRAS.has(character)) return false;
    }
    return true;
}
