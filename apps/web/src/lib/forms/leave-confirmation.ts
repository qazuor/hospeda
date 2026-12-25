/**
 * @file leave-confirmation.ts
 * @description Lets code that leaves the page (not a link) settle the unsaved
 * changes question first (HOS-3226).
 *
 * Kept apart from `leave-warning-registry`, which plugs its dialog in here only
 * while a warning is active. The header islands import this module on every
 * page, and must not bring the dialog and its texts into the critical bundle.
 */

/** How long a confirmed departure silences `beforeunload`; it fires as soon as the load starts. */
const CONFIRMED_UNLOAD_MS = 1000;

type LeaveConfirmer = () => Promise<boolean>;

let activeConfirmer: LeaveConfirmer | null = null;
/** Until when (`Date.now()`) the native prompt stays quiet. */
let unloadAllowedUntil = 0;

/**
 * Plugs in the question to ask, or removes it when no warning is active.
 *
 * @param params.confirmer - Resolves to `true` when the page may be left.
 */
export function setLeaveConfirmer({
    confirmer
}: {
    readonly confirmer: LeaveConfirmer | null;
}): void {
    activeConfirmer = confirmer;
}

/**
 * Asks every active warning, so the answer is known BEFORE anything is saved.
 * Call it synchronously from the click handler: a click the registry is
 * replaying was already confirmed and is not asked again.
 *
 * @returns `true` when the page may be left.
 */
export async function confirmLeavingPage(): Promise<boolean> {
    return activeConfirmer ? activeConfirmer() : true;
}

/**
 * Silences the native `beforeunload` prompt for the full page load that starts
 * right after this call. Only for a departure {@link confirmLeavingPage}
 * accepted. It expires on its own, so a load that never happens leaves the page
 * guarded again.
 */
export function allowConfirmedUnload(): void {
    unloadAllowedUntil = Date.now() + CONFIRMED_UNLOAD_MS;
}

/** Whether the unload in progress was already confirmed. */
export function isUnloadConfirmed(): boolean {
    return Date.now() < unloadAllowedUntil;
}

/** @internal test-only. Forgets the confirmer and any allowed unload. */
export function resetLeaveConfirmation(): void {
    activeConfirmer = null;
    unloadAllowedUntil = 0;
}
