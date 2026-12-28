/**
 * @file invalid-rows.ts
 * @description Locates the rows of a refused save, so a collapsed list can open and
 * mark them: the payload is read with the SAME schema the API validates it with.
 */

/** The part of a Zod schema this module reads. */
interface PayloadSchema {
    safeParse(value: unknown): {
        readonly error?: {
            readonly issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey> }>;
        };
    };
}

/**
 * Indexes of the draft rows whose payload entry the schema refuses.
 *
 * Drafts the payload leaves out (an untitled row) shift the indexes, so `isSent`
 * must be the same rule the payload builder filters with.
 *
 * @param params.schema - The request schema.
 * @param params.payload - The body that was sent.
 * @param params.path - Where the row array sits in the body, e.g. `['specials']`.
 * @param params.drafts - The rows on screen, in order.
 * @param params.isSent - Whether a draft is part of the payload.
 * @returns The indexes into `drafts`; empty when no issue names a row.
 */
export function findInvalidRows<T>({
    schema,
    payload,
    path,
    drafts,
    isSent
}: {
    readonly schema: PayloadSchema;
    readonly payload: unknown;
    readonly path: ReadonlyArray<string | number>;
    readonly drafts: readonly T[];
    readonly isSent: (draft: T) => boolean;
}): ReadonlySet<number> {
    const sent = drafts.flatMap((draft, index) => (isSent(draft) ? [index] : []));
    const rows = new Set<number>();
    for (const issue of schema.safeParse(payload).error?.issues ?? []) {
        if (!path.every((segment, i) => issue.path[i] === segment)) continue;
        const position = issue.path[path.length];
        const index = typeof position === 'number' ? sent[position] : undefined;
        if (index !== undefined) rows.add(index);
    }
    return rows;
}
