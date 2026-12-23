/** Browser event announcing that the owner withdrew a recurring add-on (HOS-3205). */
export const ADDON_WITHDRAWN_EVENT = 'hospeda:addon-withdrawn';

/** Tells the other add-on islands of the page that the list changed. */
export function announceAddonWithdrawn(): void {
    window.dispatchEvent(new CustomEvent(ADDON_WITHDRAWN_EVENT));
}

/**
 * Listens for {@link announceAddonWithdrawn}.
 *
 * @param input.listener - Called on every withdrawal.
 * @returns The function that removes the listener.
 */
export function onAddonWithdrawn({ listener }: { readonly listener: () => void }): () => void {
    window.addEventListener(ADDON_WITHDRAWN_EVENT, listener);
    return () => window.removeEventListener(ADDON_WITHDRAWN_EVENT, listener);
}
