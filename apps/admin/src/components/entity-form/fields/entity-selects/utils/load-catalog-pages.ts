/** Loads the first page to discover the catalog size, then loads the rest concurrently. */
export async function loadCatalogPages<T>({
    fetchPage,
    maxPages
}: {
    readonly fetchPage: (page: number) => Promise<{
        readonly data?: {
            readonly data?: {
                readonly items?: readonly T[];
                readonly pagination?: { readonly totalPages: number };
            };
        };
    }>;
    readonly maxPages: number;
}): Promise<T[]> {
    const first = (await fetchPage(1)).data?.data;
    const remaining = Math.max(0, Math.min(first?.pagination?.totalPages ?? 1, maxPages) - 1);
    const pages = await Promise.all(
        Array.from({ length: remaining }, (_, index) => fetchPage(index + 2))
    );
    return [
        ...(first?.items ?? []),
        ...pages.flatMap((response) => response.data?.data?.items ?? [])
    ];
}
