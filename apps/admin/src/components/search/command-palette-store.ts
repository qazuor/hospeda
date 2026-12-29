/**
 * command-palette-store — the open state of the search palette, outside React
 * (HOS-4208). The keyboard shortcut and the topbar button live inside
 * `CommandPalette`; the phone bar (F6.12) opens the same palette from its
 * «Buscar» button, so the state cannot be a `useState` of that component.
 *
 * A module-level store with `useSyncExternalStore`: no dependency, no context.
 *
 * @module components/search/command-palette-store
 */

import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

const emit = (): void => {
    for (const listener of listeners) listener();
};

/** Subscribe to open-state changes; returns the unsubscribe function. */
export const subscribeCommandPalette = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

/** The palette's open state, readable outside React. */
export const isCommandPaletteOpen = (): boolean => open;

export const commandPaletteStore = {
    isOpen: isCommandPaletteOpen,
    subscribe: subscribeCommandPalette,
    /** Opens the palette (idempotent). */
    open: (): void => {
        if (open) return;
        open = true;
        emit();
    },
    /** Closes the palette (idempotent). */
    close: (): void => {
        if (!open) return;
        open = false;
        emit();
    },
    /** Opens when closed and the other way round. */
    toggle: (): void => {
        if (open) {
            commandPaletteStore.close();
        } else {
            commandPaletteStore.open();
        }
    }
};

/** React binding: `true` while the palette is open. */
export function useCommandPaletteOpen(): boolean {
    return useSyncExternalStore(
        commandPaletteStore.subscribe,
        commandPaletteStore.isOpen,
        commandPaletteStore.isOpen
    );
}
