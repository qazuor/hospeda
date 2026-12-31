/**
 * @file use-photo-focus.ts
 * @description Gives the keyboard focus back after a photo is moved or deleted. While the change is
 * saved every control is disabled, and a deleted photo takes its button with it: in both cases the
 * browser drops the focus at the top of the page.
 */

import { useCallback, useEffect, useState } from 'react';

/** The controls of a photo that can lose the focus, as `data-photo-control` names them. */
export type PhotoControl = 'remove' | 'up' | 'down' | 'drag';

/** Where the focus was when the change began. */
interface PhotoFocusOrigin {
    readonly id: string;
    readonly control: PhotoControl;
    /** The place of the photo, for the one that takes it when it is deleted. */
    readonly index: number;
    readonly grid: HTMLElement | null;
}

const tilesOf = (grid: HTMLElement): HTMLElement[] => [
    ...grid.querySelectorAll<HTMLElement>('[data-sortable-id]')
];

/** Whether nothing that can be used has the focus. */
function isFocusLost(): boolean {
    const { activeElement } = document;
    return !activeElement || activeElement === document.body || activeElement.matches(':disabled');
}

/** The control to focus: the same one, or the nearest that can be used. */
function findTarget({
    id,
    control,
    index,
    grid
}: PhotoFocusOrigin): HTMLElement | null | undefined {
    if (!grid) return null;
    const tiles = tilesOf(grid);
    const tile =
        tiles.find((element) => element.dataset.sortableId === id) ??
        tiles[Math.min(index, tiles.length - 1)];
    // Without photos what is left is the button that adds them.
    if (!tile) return grid.querySelector<HTMLElement>('button:enabled');
    // The first photo cannot go up, nor the last one down.
    const opposite = control === 'up' ? 'down' : 'up';
    return (
        tile.querySelector<HTMLElement>(`[data-photo-control="${control}"]:enabled`) ??
        tile.querySelector<HTMLElement>(`[data-photo-control="${opposite}"]:enabled`)
    );
}

/**
 * Keeps the focus in the gallery through a change.
 *
 * @param params.disabled - The controls cannot be used now
 * @returns `keepFocus`, which runs a change of one photo and puts the focus back when it ends. It
 *   never takes the focus from something the owner is using
 */
export function usePhotoFocus({ disabled }: { readonly disabled: boolean }): {
    readonly keepFocus: (input: {
        readonly id: string;
        readonly control: PhotoControl;
        readonly run: () => void | Promise<void>;
    }) => void;
} {
    const [origin, setOrigin] = useState<PhotoFocusOrigin | null>(null);

    useEffect(() => {
        if (!origin || disabled) return;
        setOrigin(null);
        if (isFocusLost()) findTarget(origin)?.focus();
    }, [origin, disabled]);

    const keepFocus = useCallback(
        async ({
            id,
            control,
            run
        }: {
            readonly id: string;
            readonly control: PhotoControl;
            readonly run: () => void | Promise<void>;
        }) => {
            const tile = [...document.querySelectorAll<HTMLElement>('[data-sortable-id]')].find(
                (element) => element.dataset.sortableId === id
            );
            const grid = tile?.parentElement ?? null;
            const index = tile && grid ? tilesOf(grid).indexOf(tile) : 0;
            await run();
            setOrigin({ id, control, index, grid });
        },
        []
    );

    return { keepFocus };
}
