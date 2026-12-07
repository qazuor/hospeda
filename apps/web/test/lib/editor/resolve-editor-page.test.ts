import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadAccommodationEditorData = vi.fn();
const findEditorSectionBySlug = vi.fn();

vi.mock('@/lib/api/accommodation-editor-data', () => ({
    loadAccommodationEditorData: (args: unknown) => loadAccommodationEditorData(args)
}));

vi.mock('@/lib/editor/accommodation-editor-sections', () => ({
    findEditorSectionBySlug: (args: unknown) => findEditorSectionBySlug(args)
}));

vi.mock('@/lib/middleware-helpers', () => ({
    buildLoginRedirect: ({ locale, currentUrl }: { locale: string; currentUrl: string }) =>
        `/${locale}/auth/signin?redirectTo=${encodeURIComponent(currentUrl)}`
}));

const { resolveEditorPage } = await import('@/lib/editor/resolve-editor-page');

const COOKIE = 'better-auth.session_token=abc123';

function okEditorData() {
    return {
        accommodation: { name: 'Casa del Sol', ownerId: 'user-1' },
        destinations: [],
        amenities: [],
        features: [],
        translations: null,
        featuredImage: null,
        gallery: [],
        faqs: [{ id: 'faq-1', question: 'Check-in', answer: '14:00' }]
    };
}

function createAstro({
    cookieHeader = COOKIE,
    user = { id: 'user-1', permissions: ['accommodation.update.own'] },
    accommodationId = 'acc-1'
}: {
    readonly cookieHeader?: string | null;
    readonly user?: { readonly id: string; readonly permissions: readonly string[] } | null;
    readonly accommodationId?: string;
} = {}) {
    const redirects: string[] = [];

    return {
        astro: {
            locals: {
                locale: 'es',
                user
            },
            url: new URL(
                `https://example.com/es/mi-cuenta/propiedades/${accommodationId}/editar/preguntas/`
            ),
            params: { id: accommodationId },
            request: {
                headers: new Headers(cookieHeader ? { cookie: cookieHeader } : {})
            },
            redirect: (location: string) => {
                redirects.push(location);
                return new Response(null, { status: 302, headers: { Location: location } });
            }
        },
        redirects
    };
}

describe('resolveEditorPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        findEditorSectionBySlug.mockReturnValue({ id: 'faqs' });
        loadAccommodationEditorData.mockResolvedValue({ status: 'ok', data: okEditorData() });
    });

    it('forwards the SSR cookie header when resolving the FAQ editor route (HOS-786)', async () => {
        const { astro } = createAstro();

        const result = await resolveEditorPage({
            astro: astro as never,
            sectionSlug: 'preguntas',
            need: ['faqs']
        });

        expect(loadAccommodationEditorData).toHaveBeenCalledWith({
            accommodationId: 'acc-1',
            cookieHeader: COOKIE,
            need: ['faqs']
        });
        expect(result).toMatchObject({
            accommodationId: 'acc-1',
            sectionId: 'faqs'
        });
    });

    it('hands the viewer to the page so it never reads Astro.locals.user (AC-31)', async () => {
        const { astro } = createAstro();

        const result = await resolveEditorPage({ astro: astro as never, sectionSlug: null });

        expect(result.viewer).toEqual({
            id: 'user-1',
            permissions: ['accommodation.update.own'],
            ownsListing: true
        });
    });

    it('reports ownsListing=false when the viewer is staff editing another owner listing', async () => {
        const { astro } = createAstro({
            user: { id: 'editor-9', permissions: ['accommodation.update.own'] }
        });

        const result = await resolveEditorPage({ astro: astro as never, sectionSlug: null });

        expect(result.viewer?.ownsListing).toBe(false);
    });

    it('reports ownsListing=false when the listing carries no owner id', async () => {
        loadAccommodationEditorData.mockResolvedValue({
            status: 'ok',
            data: { ...okEditorData(), accommodation: { name: 'Casa del Sol', ownerId: '' } }
        });
        const { astro } = createAstro({
            user: { id: '', permissions: ['accommodation.update.own'] }
        });

        const result = await resolveEditorPage({ astro: astro as never, sectionSlug: null });

        expect(result.viewer?.ownsListing).toBe(false);
    });

    it('denies create-only authority before any accommodation load', async () => {
        const { astro } = createAstro({
            user: { id: 'user-1', permissions: ['accommodation.create'] }
        });
        const result = await resolveEditorPage({ astro: astro as never, sectionSlug: null });
        expect(result.redirect?.headers.get('Location')).toBe('/es/mi-cuenta/');
        expect(loadAccommodationEditorData).not.toHaveBeenCalled();
    });

    it('passes undefined when the request carries no cookie header', async () => {
        const { astro } = createAstro({ cookieHeader: null });

        await resolveEditorPage({
            astro: astro as never,
            sectionSlug: 'preguntas',
            need: ['faqs']
        });

        expect(loadAccommodationEditorData).toHaveBeenCalledWith({
            accommodationId: 'acc-1',
            cookieHeader: undefined,
            need: ['faqs']
        });
    });

    it('keeps path AND query string in the login return URL (HOS-2433)', async () => {
        const { astro, redirects } = createAstro({ user: null });
        astro.url = new URL(
            'https://example.com/es/mi-cuenta/propiedades/acc-1/editar/preguntas/?tab=2'
        );

        const result = await resolveEditorPage({
            astro: astro as never,
            sectionSlug: 'preguntas',
            need: ['faqs']
        });

        expect(result.redirect).toBeDefined();
        expect(redirects[0]).toBe(
            `/es/auth/signin?redirectTo=${encodeURIComponent('/es/mi-cuenta/propiedades/acc-1/editar/preguntas/?tab=2')}`
        );
    });
});
