import type { AuthState } from './auth-session';

const TTL_MS = 60_000;
const CHANGE_TTL_MS = 300_000;
const MAX_REREADS = 2;
const EPOCH_KEY = 'hospeda:admin:auth-epoch';
const CHANGE_PREFIX = `${EPOCH_KEY}:changing:`;

let generation = 0;
let changes = 0;
let cached:
    | { readonly session: AuthState; readonly expiresAt: number; readonly epoch: string | null }
    | undefined;
let inFlight:
    | { readonly epoch: string | null; readonly result: Promise<AuthState | undefined> }
    | undefined;

function newBoundaryId() {
    return Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join('-');
}

function browserBoundary({ now }: { readonly now: number }) {
    try {
        const storage = window.localStorage;
        let changing = false;
        const expired = [];
        for (const key of Object.keys(storage)) {
            if (!key.startsWith(CHANGE_PREFIX)) continue;
            const value = storage.getItem(key);
            if (value === null) continue;
            const timestamp = Number(value);
            if (!/^\d+$/.test(value) || timestamp > now || now - timestamp > CHANGE_TTL_MS) {
                expired.push(key);
            } else {
                changing = true;
            }
        }
        if (expired.length > 0) {
            // Invalidate reads spanning the abandoned change before allowing reuse.
            storage.setItem(EPOCH_KEY, newBoundaryId());
            for (const key of expired) storage.removeItem(key);
        }
        return { epoch: storage.getItem(EPOCH_KEY), changing };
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
    const id = newBoundaryId();
    const key = `${CHANGE_PREFIX}${id}`;
    let storage: Storage | undefined;
    try {
        storage = window.localStorage;
        storage.setItem(key, String(Date.now()));
        storage.setItem(EPOCH_KEY, key);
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
            // A leftover marker disables reuse until it expires.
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

    for (let rereads = 0; rereads <= MAX_REREADS; rereads++) {
        const session = await readBrowserSession({ fetchSession, nowMs });
        if (session !== undefined) return session;
    }
    throw new Error('Admin session changed during navigation');
}

function readBrowserSession({
    fetchSession,
    nowMs
}: {
    readonly fetchSession: () => Promise<AuthState>;
    readonly nowMs: () => number;
}): AuthState | Promise<AuthState | undefined> {
    const boundary = browserBoundary({ now: nowMs() });
    const epoch = boundary?.epoch ?? null;
    const canReuse = Boolean(boundary && !boundary.changing && changes === 0);
    if (canReuse && cached?.epoch === epoch && nowMs() < cached.expiresAt) return cached.session;
    if (canReuse && inFlight?.epoch === epoch) return inFlight.result;

    const readGeneration = generation;
    const changed = (current: ReturnType<typeof browserBoundary>) =>
        generation !== readGeneration || epoch !== (current?.epoch ?? null);
    const read = async (): Promise<AuthState | undefined> => {
        let session: AuthState;
        try {
            session = await fetchSession();
        } catch (error) {
            if (changed(browserBoundary({ now: nowMs() }))) return undefined;
            throw error;
        }
        const current = browserBoundary({ now: nowMs() });
        // All joined callers discard this attempt and can join the next one.
        if (changed(current)) return undefined;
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

    const result = read().finally(() => {
        if (inFlight?.result === result) inFlight = undefined;
    });
    inFlight = { epoch, result };
    return result;
}
