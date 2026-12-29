import { expect, it, vi } from 'vitest';
import { loadAllAmenities } from '@/components/entity-form/fields/entity-selects/utils/amenity-api.utils';
import { loadAllFeatures } from '@/components/entity-form/fields/entity-selects/utils/feature-api.utils';
import { loadAllPoiCategories } from '@/components/entity-form/fields/entity-selects/utils/poi-category-api.utils';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it.each([
    loadAllAmenities,
    loadAllFeatures,
    loadAllPoiCategories
])('%s starts both remaining pages before either completes', async (load) => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    const pages: number[] = [];
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        const page = Number(new URL(path, 'https://test.invalid').searchParams.get('page'));
        pages.push(page);
        if (page > 1) await pending;
        return {
            data: {
                data: {
                    items: [{ id: String(page), slug: `item-${page}`, name: `Item ${page}` }],
                    pagination: { totalPages: 3 }
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>;
    });
    const result = load();
    try {
        await vi.waitFor(() => expect(pages).toEqual([1, 2, 3]), { timeout: 300 });
    } finally {
        release();
        expect((await result).map((item) => item.value)).toEqual(['1', '2', '3']);
    }
});
