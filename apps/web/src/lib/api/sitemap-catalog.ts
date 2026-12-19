import { z } from 'zod';

/**
 * `type` is a plain enum string for accommodations, venues and experiences, but
 * an object `{ slug, name, nameI18n }` for partners. Both normalise to a string
 * (the object's slug), so grouping consumers never see an object.
 */
const itemTypeSchema = z
    .union([z.string(), z.looseObject({ slug: z.string().nullish() })])
    .nullish()
    .transform((value) => (typeof value === 'object' && value !== null ? value.slug : value));

const itemSchema = z.looseObject({
    slug: z.string().nullish(),
    id: z.string().nullish(),
    updatedAt: z.string().nullish(),
    updated_at: z.string().nullish(),
    accommodationsCount: z.number().nullish(),
    eventsCount: z.number().nullish(),
    type: itemTypeSchema,
    destinationId: z.string().nullish(),
    // HOS-3154: hierarchy fields read by the sitemap to resolve a department's
    // child cities (its own counts are always zero).
    destinationType: z.string().nullish(),
    path: z.string().nullish(),
    location: z.object({ destinationId: z.string().nullish() }).nullish(),
    attractions: z.array(z.object({ id: z.string().nullish() })).nullish(),
    description: z.string().nullish(),
    hasPublicPage: z.boolean().optional(),
    hasOwnPage: z.boolean().optional()
});

/** Public catalog fields read by the sitemap, retaining translation and media fields. */
export type SitemapCatalogItem = z.infer<typeof itemSchema>;

const pageSchema = z.object({
    success: z.literal(true),
    data: z.object({
        items: z.array(itemSchema),
        pagination: z.object({ total: z.int().nonnegative(), totalPages: z.int().nonnegative() })
    })
});

/** Read the complete public catalog or throw; a partial read is never publishable. */
export async function fetchSitemapCatalog({
    apiUrl,
    resource,
    filters
}: {
    readonly apiUrl: string;
    readonly resource: string;
    readonly filters?: Readonly<Record<string, string>>;
}): Promise<readonly SitemapCatalogItem[]> {
    const pageSize = 100;
    const allItems: SitemapCatalogItem[] = [];
    const seen = new Set<string>();
    for (let page = 1; ; page += 1) {
        const params = new URLSearchParams({
            ...filters,
            page: String(page),
            pageSize: String(pageSize)
        });
        const failure = `Sitemap catalog ${resource}, page ${page}`;
        try {
            const response = await fetch(`${apiUrl}/api/v1/public/${resource}?${params}`, {
                signal: AbortSignal.timeout(15_000)
            });
            if (!response.ok || /\bno-store\b/i.test(response.headers.get('cache-control') ?? '')) {
                throw new Error(`Upstream unavailable (HTTP ${response.status})`);
            }
            const parsed = pageSchema.safeParse(await response.json());
            if (!parsed.success) throw new Error('Invalid list response');
            const { items, pagination } = parsed.data.data;
            for (const item of items) {
                const key = item.id || item.slug;
                if (key && seen.has(key)) throw new Error('Duplicate item across catalog pages');
                if (key) seen.add(key);
            }
            allItems.push(...items);
            if (page >= pagination.totalPages) {
                if (allItems.length !== pagination.total) throw new Error('Incomplete catalog');
                return allItems;
            }
            if (!items.length || allItems.length >= pagination.total) {
                throw new Error('Inconsistent pagination');
            }
        } catch (cause) {
            throw new Error(failure, { cause });
        }
    }
}
