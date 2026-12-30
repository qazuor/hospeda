import type { AuthState } from './auth-session';

const TTL_MS = 60_000;
const EPOCH_KEY = 'hospeda:admin:auth-epoch';
const CHANGE_PREFIX = `${EPOCH_KEY}:changing:`;

let generation = 0;
let changes = 0;
let cached:
    | { readonly session: AuthState; readonly expiresAt: number; readonly epoch: string | null }
    | undefined;
let inFlight: { readonly epoch: string | null; readonly result: Promise<AuthState> } | undefined;

function browserBoundary() {
    try {
        const storage = window.localStorage;
        const epoch = storage.getItem(EPOCH_KEY);
        // A tab closed mid-change leaves a marker. Bypass the cache in that
        // case rather than risking reuse across a change whose outcome is unknown.
        const changing = Object.keys(storage).some((key) => key.startsWith(CHANGE_PREFIX));
        return { storage, epoch, changing };
    } catch {
        return undefined;
    }
}

/** Clears the browser session, including ownership of any in-progress read. */
export function invalidateAuthSession(): void {
    if (typeof window === 'undefined') return;
    generation++;
    cached = undefined;
    inFlight = undefined;
}

/**
 * Invalidates before and after an operation that can replace the admin cookie
 * or its password-change flag. Only an opaque boundary marker crosses tabs;
 * neither session data nor credentials are written to storage.
 */
export async function withAuthSessionChange<T>({
    change
}: {
    readonly change: () => Promise<T>;
}): Promise<T> {
    if (typeof window === 'undefined') return change();
    invalidateAuthSession();
    changes++;
    const storage = browserBoundary()?.storage;
    const id = Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join('-');
    const key = `${CHANGE_PREFIX}${id}`;
    try {
        storage?.setItem(key, '1');
        storage?.setItem(EPOCH_KEY, key);
    } catch {
        // Auth must still work when browser storage is unavailable.
    }
    try {
        return await change();
    } finally {
        try {
            storage?.setItem(EPOCH_KEY, id);
            storage?.removeItem(key);
        } catch {
            // Leaving the marker behind disables reuse, which is safe.
        }
        changes--;
        invalidateAuthSession();
    }
}

/** Reads the navigation session. SSR never reads or writes the browser cache. */
export async function getCachedAuthSession({
    fetch: fetchSession,
    nowMs = Date.now
}: {
    readonly fetch: () => Promise<AuthState>;
    readonly nowMs?: () => number;
}): Promise<AuthState> {
    if (typeof window === 'undefined') return fetchSession();

    const boundary = browserBoundary();
    const epoch = boundary?.epoch ?? null;
    const canReuse = Boolean(boundary && !boundary.changing && changes === 0);
    if (canReuse && cached?.epoch === epoch && nowMs() < cached.expiresAt) return cached.session;
    if (canReuse && inFlight?.epoch === epoch) return inFlight.result;

    const readGeneration = generation;
    const read = async () => {
        const session = await fetchSession();
        const current = browserBoundary();
        if (generation !== readGeneration || epoch !== (current?.epoch ?? null)) {
            // Do not let even the original caller navigate with the old identity.
            throw new Error('Admin session changed during navigation');
        }
        // A forced change can be cleared externally. Always read it afresh;
        // caching it could loop between the protected and forced routes.
        if (
            canReuse &&
            current &&
            !current.changing &&
            session.isAuthenticated &&
            session.userId &&
            !session.isUnreadable &&
            !session.passwordChangeRequired &&
            session.permissions.length > 0
        ) {
            cached = { session, expiresAt: nowMs() + TTL_MS, epoch };
        }
        return session;
    };
    if (!canReuse) return read();

    const result = read();
    inFlight = { epoch, result };
    try {
        return await result;
    } finally {
        if (inFlight?.result === result) inFlight = undefined;
    }
}
