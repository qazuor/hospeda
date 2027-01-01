/**
 * What a failed write on the units of a listing tells about the change (HOS-55, U13.3).
 */
import { isApiError } from '@/lib/errors';

/** What the panel found out by itself, by the name of its text. */
export type UnitWriteErrorKind =
    | 'offline'
    | 'listUnread'
    | 'notAdded'
    | 'unconfirmedAddition'
    | 'groupAlreadyCreated'
    | 'unitsAlreadyAdded'
    | 'areaAlreadyCreated';

/** A write that failed for something the panel checked, not for a refusal of the API. */
export class UnitWriteError extends Error {
    readonly kind: UnitWriteErrorKind;
    readonly params: Readonly<Record<string, unknown>>;

    constructor({
        kind,
        params = {}
    }: {
        readonly kind: UnitWriteErrorKind;
        readonly params?: Readonly<Record<string, unknown>>;
    }) {
        super(kind);
        this.name = 'UnitWriteError';
        this.kind = kind;
        this.params = params;
    }
}

/** Whether the change may have been made in spite of the error: nobody read a clear answer. */
export function mayHaveHappened(error: unknown): boolean {
    return !isApiError(error) || error.status >= 500 || error.status === 408;
}

/**
 * Whether the server may still be making the change: not finding it yet does not mean that it will
 * not be there. 502, 504 and 52x come from what is in front of the server, not from it.
 */
export function mayStillHappen(error: unknown): boolean {
    return !isApiError(error) || [408, 502, 504].includes(error.status) || error.status >= 520;
}
