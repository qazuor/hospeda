/**
 * @file use-claim-token.ts
 * @description Takes the claim token out of the address (HOS-354 §6.7).
 */

import { AccountClaimTokenSchema } from '@repo/schemas';
import { useEffect, useState } from 'react';

/** `undefined` until the address is read, `null` when it brings no usable token. */
export type ClaimToken = string | null | undefined;

/**
 * Reads `#t=` once and removes it, so the link does not stay in the history nor in a
 * screenshot. The fragment never reaches a server.
 */
export function useClaimToken(): ClaimToken {
    const [token, setToken] = useState<ClaimToken>(undefined);
    useEffect(() => {
        const raw = new URLSearchParams(window.location.hash.slice(1)).get('t');
        if (raw) window.history.replaceState(null, '', window.location.pathname);
        const parsed = AccountClaimTokenSchema.safeParse(raw);
        // Development runs effects twice, and the second time the address is already clean.
        setToken((current) => current || (parsed.success ? parsed.data : null));
    }, []);
    return token;
}
