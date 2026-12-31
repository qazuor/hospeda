/**
 * @file unit-write-outcome.ts
 * @description What a failed write on the units tells about the change (HOS-55).
 */

import type { ApiError } from '@/lib/api/types';

/** Whether the change may have been made in spite of the error: 408 is the timeout of the client. */
export function mayHaveHappened({ status }: ApiError): boolean {
    return status === 0 || status === 408 || status >= 500;
}

/**
 * Whether the server may still be making the change: nobody heard its answer, so not finding the
 * change yet does not mean that it will not be there.
 */
export function mayStillHappen({ status }: ApiError): boolean {
    // 502, 504 and 52x come from what is in front of the server, not from it.
    return [0, 408, 502, 504].includes(status) || status >= 520;
}
