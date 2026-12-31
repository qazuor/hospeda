/**
 * @file unit-write-outcome.ts
 * @description What a failed write on the units tells about the change (HOS-55).
 */

import type { ApiError } from '@/lib/api/types';

/** Whether the change may have been made in spite of the error: 408 is the timeout of the client. */
export function mayHaveHappened({ status }: ApiError): boolean {
    return status === 0 || status === 408 || status >= 500;
}
