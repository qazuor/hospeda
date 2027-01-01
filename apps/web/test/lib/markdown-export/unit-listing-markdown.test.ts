/**
 * HOS-55 U9.7: the Markdown twin of a listing with units says what its page says (AC-8.13), and
 * the twin of a common listing does not change by one byte.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: vi.fn() }
}));

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar/', getNoindexHosts: () => '' };
});

import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import { PAYLOADS } from './markdown-fixtures';

/** The twin the endpoint answers for this payload. */
async function twin(data: Record<string, unknown>, lang = 'es'): Promise<string> {
    const response = await serveEntityMarkdown({
        entityType: 'accommodation',
        lang,
        slug: 'casa-del-rio',
        request: new Request(`https://hospeda.com.ar/${lang}/alojamientos/casa-del-rio.md`),
        fetchDetail: async () => ({ ok: true, data })
    });
    return response.text();
}

/** A common listing as the detail endpoint answers it since HOS-55: the unit fields, empty. */
const COMMON = {
    ...PAYLOADS.accommodation,
    family: 'SINGLE',
    unitNoun: null,
    unitCount: 0,
    unitGroups: [],
    commonAreas: []
};

describe('the twin of a common listing does not change', () => {
    it.each(['es', 'en', 'pt'])('is byte for byte the same in %s', async (lang) => {
        expect(await twin(COMMON, lang)).toMatchSnapshot();
    });
});
