import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useDebounce } from './use-debounce';

/** Accepts text that the router decoded as a JSON number or boolean. */
export function decodeSearchText(value: unknown): unknown {
    return typeof value === 'number' || typeof value === 'boolean' ? String(value) : value;
}

/** Keeps raw input local and publishes normalized text after a pause or alongside a filter. */
export function useUrlSearchDraft({
    searchKey,
    initialValue,
    normalize,
    readText,
    onCommit
}: {
    readonly searchKey: string;
    readonly initialValue: string;
    readonly normalize: (value: string) => string;
    readonly readText: (value: unknown) => string;
    readonly onCommit: (value: string) => void;
}) {
    const router = useRouter();
    const [draft, setDraft] = useState(initialValue);
    const [pending, setPending] = useState<{ text: string } | null>(null);
    const debounced = useDebounce(pending, 300);
    const urlText = useRef(initialValue);
    const hasLeft = useRef(false);

    useEffect(() => {
        const pathname = router.history.location.pathname.replace(/\/$/, '');
        return router.history.subscribe(({ location, action }) => {
            hasLeft.current = location.pathname.replace(/\/$/, '') !== pathname;
            if (hasLeft.current) {
                setPending(null);
                return;
            }
            // History changes before the guards settle. Acknowledge our own writes
            // without copying normalized text back into the input.
            const search: Record<string, unknown> = router.parseLocation(location).search;
            const text = readText(search[searchKey]);
            const isTraversal = action.type !== 'PUSH' && action.type !== 'REPLACE';
            if (isTraversal || urlText.current !== text) {
                urlText.current = text;
                setPending(null);
                setDraft(text);
            }
        });
    }, [router, searchKey, readText]);

    useEffect(() => {
        if (!debounced || debounced !== pending) return;
        const text = normalize(debounced.text);
        setPending(null);
        // The old page stays mounted, and typable, while the next one loads.
        if (hasLeft.current || text === urlText.current) return;
        urlText.current = text;
        onCommit(text);
    }, [debounced, pending, normalize, onCommit]);

    return {
        draft,
        editDraft(text: string) {
            setDraft(text);
            setPending({ text });
        },
        takeDraft(override?: string) {
            const text = normalize(override ?? draft);
            if (override !== undefined) setDraft(override);
            setPending(null);
            urlText.current = text;
            return text;
        }
    };
}
