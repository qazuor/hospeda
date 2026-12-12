import type { WhatsNewSection } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readClientLocaleFromPath } from '@/lib/api/client';
import { getApiUrl } from '@/lib/env';

export interface WhatsNewItem {
    readonly id: string;
    readonly title: string;
    readonly body: string;
    readonly image?: string;
    readonly publishedAt: string;
    readonly highlight: boolean;
    /** What the entry is about (HOS-2985); absent only on a cached pre-HOS-2985 response. */
    readonly section?: WhatsNewSection;
    readonly seen: boolean;
}

interface UseWhatsNewReturn {
    readonly items: readonly WhatsNewItem[];
    readonly unseenCount: number;
    readonly isLoading: boolean;
    readonly error: Error | null;
    readonly markSeen: (entryIds: readonly string[]) => void;
    readonly markAllSeen: () => void;
}

const CACHE_TTL = 60_000;

/**
 * Most ids one `PATCH /users/me/whats-new-seen` call may carry (`WhatsNewSeenBodySchema`
 * rejects more). `markSeen` splits larger lists, so no caller has to know the cap.
 */
export const WHATS_NEW_SEEN_MAX_IDS_PER_REQUEST = 50;
const WHATS_NEW_EVENT = 'hospeda:whats-new-updated';

interface CacheEntry {
    readonly data: readonly WhatsNewItem[];
    readonly timestamp: number;
}

let sharedCache: CacheEntry | null = null;

function getCached(): readonly WhatsNewItem[] | null {
    if (!sharedCache) return null;
    if (Date.now() - sharedCache.timestamp > CACHE_TTL) {
        sharedCache = null;
        return null;
    }
    return sharedCache.data;
}

function setCache(data: readonly WhatsNewItem[]): void {
    sharedCache = { data, timestamp: Date.now() };
}

function emitWhatsNewUpdate(data: readonly WhatsNewItem[]): void {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
        new CustomEvent<readonly WhatsNewItem[]>(WHATS_NEW_EVENT, { detail: data })
    );
}

export function clearWhatsNewCache(): void {
    sharedCache = null;
}

export function useWhatsNew(): UseWhatsNewReturn {
    // HOS-2452: the initial state must NOT read the module cache. `sharedCache`
    // exists only in the browser (another island may have filled it before this one
    // hydrates), so seeding state from it makes the first client render differ from
    // the server HTML, which has no cache: React error #418. The mount effect below
    // already adopts a fresh cache entry, so the cost is one effect tick.
    const [items, setItems] = useState<readonly WhatsNewItem[]>([]);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [error, setError] = useState<Error | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        function handleUpdate(event: Event): void {
            const customEvent = event as CustomEvent<readonly WhatsNewItem[]>;
            const nextItems = customEvent.detail;
            setCache(nextItems);
            setItems(nextItems);
            setIsLoading(false);
        }

        window.addEventListener(WHATS_NEW_EVENT, handleUpdate as EventListener);
        return () => {
            window.removeEventListener(WHATS_NEW_EVENT, handleUpdate as EventListener);
        };
    }, []);

    useEffect(() => {
        const cached = getCached();
        if (cached) {
            setItems(cached);
            setIsLoading(false);
            return;
        }

        let cancelled = false;

        async function fetchWhatsNew(): Promise<void> {
            try {
                // HOS-964 follow-up (2026-09-07): tell the API which language
                // this page is actually rendering — the server cannot infer it
                // (a web account has no `languageAdmin`), so without this the
                // response always fell back to Spanish regardless of the
                // `/en/` or `/pt/` URL prefix the visitor is on.
                const clientLocale = readClientLocaleFromPath();
                const url = new URL(`${getApiUrl()}/api/v1/protected/whats-new`);
                if (clientLocale) {
                    url.searchParams.set('locale', clientLocale);
                }

                const res = await fetch(url, {
                    credentials: 'include'
                });

                if (cancelled || !mountedRef.current) return;

                if (!res.ok) {
                    throw new Error(`Failed to fetch What's New: ${res.status}`);
                }

                const body = (await res.json()) as {
                    readonly data?: {
                        readonly items?: readonly WhatsNewItem[];
                        readonly unseenCount?: number;
                    };
                };
                const data = body.data?.items ?? [];

                setCache(data);
                if (!cancelled && mountedRef.current) {
                    setItems(data);
                    setError(null);
                    setIsLoading(false);
                }
            } catch (err) {
                if (cancelled || !mountedRef.current) return;
                setError(err instanceof Error ? err : new Error(String(err)));
                setIsLoading(false);
            }
        }

        void fetchWhatsNew();

        return () => {
            cancelled = true;
        };
    }, []);

    const unseenCount = items.filter((item) => !item.seen).length;

    const markSeen = useCallback((entryIds: readonly string[]): void => {
        if (entryIds.length === 0) return;

        setItems((prev) => {
            const nextItems = prev.map((item) =>
                entryIds.includes(item.id) ? { ...item, seen: true } : item
            );
            setCache(nextItems);
            emitWhatsNewUpdate(nextItems);
            return nextItems;
        });

        // The API caps each call (see WHATS_NEW_SEEN_MAX_IDS_PER_REQUEST), so a long
        // list goes out as several requests.
        for (let start = 0; start < entryIds.length; start += WHATS_NEW_SEEN_MAX_IDS_PER_REQUEST) {
            fetch(`${getApiUrl()}/api/v1/protected/users/me/whats-new-seen`, {
                method: 'PATCH',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ids: entryIds.slice(start, start + WHATS_NEW_SEEN_MAX_IDS_PER_REQUEST)
                })
            }).catch(() => {});
        }
    }, []);

    const markAllSeen = useCallback((): void => {
        const unseenIds = items.filter((item) => !item.seen).map((item) => item.id);
        if (unseenIds.length > 0) {
            markSeen(unseenIds);
        }
    }, [items, markSeen]);

    return { items, unseenCount, isLoading, error, markSeen, markAllSeen };
}
