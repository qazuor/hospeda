/**
 * What the panel does when the session could not be read (HOS-4465).
 *
 * "Could not read" is not "no session": the API did not answer, timed out or
 * failed with a 5xx. The guard never treats it as a valid session, and never
 * sends the person to the login either.
 *
 * - Entering a page: the guard throws {@link SessionUnreadableError}; the layout
 *   is replaced by a notice and no child route runs.
 * - Moving inside the page already open (sort, filter, paginate): the navigation
 *   is held before any child route runs. The page stays mounted but hidden, so
 *   a form with changes survives, and every query is paused.
 *
 * @module lib/session-read-gate
 */

import { onlineManager } from '@tanstack/react-query';
import type { AuthState } from '@/lib/auth-session';
import { fetchAuthSession, UNREADABLE_STATE } from '@/lib/auth-session';
import { getCachedAuthSession } from '@/lib/auth-session-cache';
import { adminLogger } from '@/utils/logger';

/** The only part of an error that survives the server render is its message. */
const SESSION_UNREADABLE_MESSAGE = 'ADMIN_SESSION_UNREADABLE';

/** Thrown by the `/_authed` guard when the session could not be read. */
export class SessionUnreadableError extends Error {
    constructor() {
        super(SESSION_UNREADABLE_MESSAGE);
        this.name = 'SessionUnreadableError';
    }
}

/**
 * Tells whether an error is a {@link SessionUnreadableError}, also after it
 * crossed from the server render to the browser (where it loses its class).
 *
 * @param error - Any thrown value.
 */
export function isSessionUnreadableError(error: unknown): boolean {
    return error instanceof Error && error.message === SESSION_UNREADABLE_MESSAGE;
}

/** State of the held navigation, as the layout reads it. */
export interface SessionReadGateState {
    /** The open page is hidden behind the notice. */
    readonly isHeld: boolean;
    /** The person asked to try again and the answer is not in yet. */
    readonly isRetrying: boolean;
}

const OPEN: SessionReadGateState = { isHeld: false, isRetrying: false };

// Written only from effects and from navigations in the browser: on the server
// no page is ever registered, so nothing is shared between requests.
let state: SessionReadGateState = OPEN;
let openPathname: string | null = null;
let resolveRetry: (() => void) | null = null;
const listeners = new Set<() => void>();

const setState = (next: SessionReadGateState): void => {
    if (next.isHeld !== state.isHeld) {
        // A paused query neither polls, retries nor starts until it is released.
        onlineManager.setOnline(!next.isHeld);
    }
    state = next;
    for (const listener of listeners) listener();
};

/** Store the layout subscribes to, and the actions over a held navigation. */
export const sessionReadGate = {
    subscribe: (listener: () => void): (() => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
    getState: (): SessionReadGateState => state,
    getServerState: (): SessionReadGateState => OPEN,
    /** Records which page is on screen, or `null` when the layout goes away. */
    setOpenPathname: (pathname: string | null): void => {
        openPathname = pathname;
    },
    /** Reads the session again for the held navigation. */
    retry: (): void => {
        if (!resolveRetry) return;
        setState({ isHeld: true, isRetrying: true });
        resolveRetry();
        resolveRetry = null;
    },
    /** Shows the page again and lets its queries run. */
    release: (): void => {
        resolveRetry = null;
        if (state.isHeld) setState(OPEN);
    }
} as const;

/** Holds the navigation until the person retries, or a newer navigation replaces it. */
const holdUntilRetry = ({ signal }: { readonly signal: AbortSignal }): Promise<void> =>
    new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        resolveRetry = resolve;
        setState({ isHeld: true, isRetrying: false });
    });

const readSession = async (): Promise<AuthState> => {
    try {
        return await getCachedAuthSession({ fetch: fetchAuthSession });
    } catch (error) {
        // On the server this is a misconfiguration and must stay visible. In the
        // browser it is the panel's own server not answering.
        if (typeof window === 'undefined') throw error;
        adminLogger.error('could not read the admin session', error);
        return UNREADABLE_STATE;
    }
};

/** Input for {@link readPanelSession}. RO-RO. */
export interface ReadPanelSessionInput {
    /** The admin path being navigated to. */
    readonly pathname: string;
    /** A hover preload: it must never touch the page on screen. */
    readonly preload: boolean;
    /** Aborts when a newer navigation replaces this one. */
    readonly signal: AbortSignal;
}

/**
 * Reads the session for a navigation. If it cannot be read and the navigation
 * stays on the page already open, waits for the person to retry instead of
 * returning.
 *
 * @param input - {@link ReadPanelSessionInput}
 * @returns The session, or an unreadable state the guard must refuse.
 */
export async function readPanelSession({
    pathname,
    preload,
    signal
}: ReadPanelSessionInput): Promise<AuthState> {
    let authState = await readSession();
    while (authState.isUnreadable && !preload && !signal.aborted && openPathname === pathname) {
        await holdUntilRetry({ signal });
        authState = await readSession();
    }
    return authState;
}
