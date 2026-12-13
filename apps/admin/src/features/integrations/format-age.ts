/** A translated duration piece: i18n unit key and its count. */
export type AgePiece = {
    readonly unit: 'seconds' | 'minutes' | 'hours' | 'days';
    readonly count: number;
};

/**
 * Picks the largest whole unit of an age in seconds (`90` is 1 minute).
 *
 * @param input.seconds - Age in seconds, non-negative.
 * @returns The unit and count to translate under `admin-integrations.clients.age`.
 */
export function pickAgeUnit({ seconds }: { readonly seconds: number }): AgePiece {
    if (seconds >= 86_400) return { unit: 'days', count: Math.floor(seconds / 86_400) };
    if (seconds >= 3_600) return { unit: 'hours', count: Math.floor(seconds / 3_600) };
    if (seconds >= 60) return { unit: 'minutes', count: Math.floor(seconds / 60) };
    return { unit: 'seconds', count: seconds };
}
