/**
 * @file llms-fetch.ts
 * @description Fail-closed paging reader of the public list endpoints for
 * `llms.txt` / `llms-full.txt` (HOS-3085).
 *
 * Every page's envelope, pagination block AND rows are validated with Zod
 * before anything is kept: a 200 whose rows or pagination do not match the
 * contract is a broken answer, not a shorter catalog. Any failure rejects the
 * whole read with {@link LlmsCatalogUnavailableError} so the route can answer
 * 503 + `no-store` instead of a partial file the edge would cache.
 *
 * Paging follows the API's own `pagination.totalPages`, and the read is only
 * accepted when it is internally consistent: every page but the last is full,
 * and the rows collected add up to `pagination.total`. A catalog that changes
 * between two page reads therefore fails closed too (a 503 the next request
 * recovers from), rather than silently skipping or duplicating a row.
 */

import { z } from 'zod';

/** Why the catalog could not be read. All of them mean "answer 503". */
export type LlmsCatalogFailure =
    /** The request never completed: DNS, connection refused or the timeout. */
    | 'unreachable'
    /** The API answered with a status outside 2xx. */
    | 'http-error'
    /** A 2xx whose envelope, pagination or rows break the contract. */
    | 'bad-payload'
    /** The list reports more pages than {@link MAX_PAGES}. */
    | 'too-many-pages'
    /** A count the indexability decision needs came back unknown. */
    | 'count-unknown';

/** Thrown when any entity list could not be read in full. */
export class LlmsCatalogUnavailableError extends Error {
    /** Which failure mode stopped the read. */
    readonly failure: LlmsCatalogFailure;
    /** The API path whose read failed. */
    readonly path: string;

    constructor({
        failure,
        path
    }: { readonly failure: LlmsCatalogFailure; readonly path: string }) {
        super(`llms catalog unavailable: ${failure} reading ${path}`);
        this.name = 'LlmsCatalogUnavailableError';
        this.failure = failure;
        this.path = path;
    }
}

/** Page size of every list read; the public list endpoints reject more than 100. */
export const LLMS_PAGE_SIZE = 100;

/** Hard stop for paging: 100 pages × 100 items. Past it the read fails closed. */
const MAX_PAGES = 100;

/**
 * Per-request timeout. Deliberately shorter than the sitemap's: a page read
 * here is one of many, and the whole read also answers to
 * `LLMS_READ_DEADLINE_MS` (`llms-catalog.ts`).
 */
const REQUEST_TIMEOUT_MS = 5_000;

/** The `pagination` block every public list route returns (`calculatePagination`). */
const PaginationSchema = z.object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0)
});

/** The list envelope; rows are validated separately with the caller's schema. */
const EnvelopeSchema = z.object({
    success: z.literal(true),
    data: z.object({
        items: z.array(z.unknown()),
        pagination: PaginationSchema
    })
});

async function fetchPage<TRow>({
    apiUrl,
    path,
    params,
    page,
    rowSchema,
    signal
}: {
    readonly apiUrl: string;
    readonly path: string;
    readonly params: Readonly<Record<string, string>>;
    readonly page: number;
    readonly rowSchema: z.ZodType<TRow>;
    readonly signal?: AbortSignal;
}): Promise<{
    readonly rows: readonly TRow[];
    readonly pagination: z.infer<typeof PaginationSchema>;
}> {
    const query = new URLSearchParams({
        page: String(page),
        pageSize: String(LLMS_PAGE_SIZE),
        ...params
    });
    let response: Response;
    try {
        response = await fetch(`${apiUrl}${path}?${query.toString()}`, {
            signal: signal
                ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
                : AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch {
        throw new LlmsCatalogUnavailableError({ failure: 'unreachable', path });
    }
    if (!response.ok) throw new LlmsCatalogUnavailableError({ failure: 'http-error', path });

    let json: unknown;
    try {
        json = await response.json();
    } catch {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }

    const envelope = EnvelopeSchema.safeParse(json);
    const rows = envelope.success ? z.array(rowSchema).safeParse(envelope.data.data.items) : null;
    if (!envelope.success || !rows?.success) {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }
    const { pagination } = envelope.data.data;
    // `calculatePagination` derives totalPages as ceil(total / pageSize); a page
    // whose block contradicts that cannot be trusted to bound the read.
    if (
        pagination.page !== page ||
        pagination.pageSize !== LLMS_PAGE_SIZE ||
        pagination.totalPages !== Math.ceil(pagination.total / pagination.pageSize)
    ) {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }
    return { rows: rows.data, pagination };
}

/**
 * Reads every page of a public list endpoint, validating each page's
 * envelope, pagination and rows. Rejects on the first failed or inconsistent
 * page: a `totalPages` that is not `ceil(total / pageSize)`, or a `total` /
 * `totalPages` that changes between pages of the same read.
 *
 * @param params.apiUrl - API base URL without a trailing slash.
 * @param params.path - List path, e.g. `/api/v1/public/destinations`.
 * @param params.rowSchema - Zod schema every row must satisfy.
 * @param params.params - Extra query parameters.
 * @param params.signal - Aborts the read (the caller's deadline, or a sibling
 *   read that already failed). An aborted read rejects as `unreachable`.
 * @returns Every validated row of the list.
 * @throws {LlmsCatalogUnavailableError} When any page cannot be read in full.
 */
export async function fetchAllPublicRows<TRow>({
    apiUrl,
    path,
    rowSchema,
    params = {},
    signal
}: {
    readonly apiUrl: string;
    readonly path: string;
    readonly rowSchema: z.ZodType<TRow>;
    readonly params?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
}): Promise<readonly TRow[]> {
    const first = await fetchPage({ apiUrl, path, params, page: 1, rowSchema, signal });
    const { totalPages, total } = first.pagination;
    if (totalPages > MAX_PAGES) {
        throw new LlmsCatalogUnavailableError({ failure: 'too-many-pages', path });
    }

    const all: TRow[] = [...first.rows];
    let lastCount = first.rows.length;
    for (let page = 2; page <= totalPages; page += 1) {
        if (lastCount !== LLMS_PAGE_SIZE) {
            throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
        }
        const next = await fetchPage({ apiUrl, path, params, page, rowSchema, signal });
        // The list changed under the read (a row published or removed between
        // pages): offsets shifted, so rows may be repeated or skipped.
        if (next.pagination.total !== total || next.pagination.totalPages !== totalPages) {
            throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
        }
        all.push(...next.rows);
        lastCount = next.rows.length;
    }
    if (all.length !== total) {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }
    return all;
}
