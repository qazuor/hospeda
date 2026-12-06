/**
 * @file WhatsAppAssistantSection.helpers.ts
 * @description Pure helpers for the WhatsApp assistant linking island
 * (HOS-2185 T-055). No React, no network.
 */

/** How often the island re-reads the link status while a code is pending. */
export const POLL_INTERVAL_MS = 4_000;

/** How often the countdown is recomputed. */
export const TICK_INTERVAL_MS = 1_000;

/** Minutes and zero-padded seconds of a countdown, ready for interpolation. */
export interface CountdownParts {
    readonly minutes: string;
    readonly seconds: string;
}

/**
 * Splits a remaining time into display parts. Negative values clamp to zero.
 *
 * @param input.remainingMs - Milliseconds left.
 * @returns Minutes (unpadded) and seconds (two digits).
 */
export function splitCountdown({ remainingMs }: { readonly remainingMs: number }): CountdownParts {
    const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1_000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return { minutes: String(minutes), seconds: String(seconds).padStart(2, '0') };
}

/**
 * Milliseconds left until `expiresAt`, never negative.
 *
 * @param input.expiresAt - When the code stops being valid.
 * @param input.nowMs - Current time in epoch milliseconds.
 */
export function remainingUntil({
    expiresAt,
    nowMs
}: {
    readonly expiresAt: Date;
    readonly nowMs: number;
}): number {
    return Math.max(0, expiresAt.getTime() - nowMs);
}
