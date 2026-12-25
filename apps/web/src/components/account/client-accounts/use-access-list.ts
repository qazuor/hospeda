/**
 * @file use-access-list.ts
 * @description Loads one page of an access list and reloads it after a change (HOS-354).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AsyncResult } from '@/components/account/ui';
import type { ApiResult, PaginatedResponse } from '@/lib/api/types';

/** Result of {@link useAccessList}. */
export interface AccessList<T> {
    readonly state: AsyncResult<PaginatedResponse<T>>;
    readonly reload: () => void;
}

/**
 * Loads a list on mount and whenever `load` changes.
 *
 * @param input.load - Reads the page. Memoize it: a new function is a new request.
 */
export function useAccessList<T>({
    load
}: {
    readonly load: () => Promise<ApiResult<PaginatedResponse<T>>>;
}): AccessList<T> {
    const [state, setState] = useState<AsyncResult<PaginatedResponse<T>>>({ status: 'loading' });
    const latest = useRef(0);

    const reload = useCallback(() => {
        latest.current += 1;
        const request = latest.current;
        void load().then((result) => {
            // An older answer must not replace a newer one.
            if (request !== latest.current) return;
            if (!result.ok) setState({ status: 'error', retry: reload });
            else if (result.data.items.length === 0) setState({ status: 'empty' });
            else setState({ status: 'ready', data: result.data });
        });
    }, [load]);

    useEffect(() => {
        reload();
        return () => {
            latest.current += 1;
        };
    }, [reload]);

    return { state, reload };
}
