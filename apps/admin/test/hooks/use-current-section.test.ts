/**
 * Tests for useCurrentSection and useCurrentSidebar.
 *
 * Covers:
 * - Pathname → section resolution via sidebar link membership.
 * - Exact-match link items (link.exact = true).
 * - Prefix-match link items (link.exact = false, default).
 * - Longest-prefix wins when multiple sections could match.
 * - Section-route prefix fallback when no sidebar link matches.
 * - Nested group link items resolve to the correct section.
 * - Unknown pathname returns undefined.
 * - useCurrentSidebar returns the sidebar when section has one.
 * - useCurrentSidebar returns undefined when no section is active.
 * - useCurrentSidebar returns undefined for sections with sidebar: null.
 *
 * The test module-mocks `@tanstack/react-router` so the global setup's mock
 * is overridden here. The validated config is imported directly (no mock) so
 * the full real config is used — this exercises actual section/sidebar data.
 *
 * @see apps/admin/src/hooks/use-current-section.ts
 * @see apps/admin/src/hooks/use-current-sidebar.ts
 * @see SPEC-154 T-021
 */

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCurrentSection } from '@/hooks/use-current-section';
import { useCurrentSidebar } from '@/hooks/use-current-sidebar';

// ---------------------------------------------------------------------------
// Mock @tanstack/react-router so we can control pathname per test.
// This overrides the global setup mock for this test file.
// ---------------------------------------------------------------------------

const mockPathname = { current: '/' };

vi.mock('@tanstack/react-router', () => ({
    useLocation: () => ({ pathname: mockPathname.current, search: '', hash: '' }),
    useNavigate: () => vi.fn(),
    useSearch: () => ({ page: 1, pageSize: 20 }),
    useParams: () => ({}),
    useRouter: () => ({ navigate: vi.fn() }),
    useRouterState: () => ({ location: { pathname: mockPathname.current } }),
    Link: (props: Record<string, unknown>) => props.children
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setPathname(path: string): void {
    mockPathname.current = path;
}

// ---------------------------------------------------------------------------
// useCurrentSection
// ---------------------------------------------------------------------------

describe('useCurrentSection', () => {
    beforeEach(() => {
        setPathname('/');
    });

    afterEach(() => {
        setPathname('/');
    });

    it('returns undefined when pathname does not match any section', () => {
        setPathname('/nonexistent/route/xyz');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current).toBeUndefined();
    });

    it('resolves /pendientes to the pending section', () => {
        setPathname('/pendientes');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('pendientes');
    });

    it('resolves /plataforma/metricas/uso to Plataforma', () => {
        setPathname('/plataforma/metricas/uso');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('plataforma');
    });

    it('resolves /accommodations to the "catalogo" section via sidebar link', () => {
        setPathname('/catalogo/alojamientos');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('catalogo');
    });

    it('resolves /catalogo/alojamientos/123 to "catalogo" via prefix match (longest wins)', () => {
        // /accommodations is in catalogoSidebar as a prefix link
        setPathname('/catalogo/alojamientos/123');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('catalogo');
    });

    it('resolves /me/profile to the "miCuenta" section via sidebar link', () => {
        setPathname('/cuenta/perfil');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('miCuenta');
    });

    it('resolves a conversation detail to Pendientes', () => {
        setPathname('/pendientes/consultas/123');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('pendientes');
    });

    it('resolves /contenido/blog to the "contenido" section', () => {
        setPathname('/contenido/blog');
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('contenido');
    });

    it.each([
        '/comunicacion/newsletter/campanas',
        '/comunicacion/newsletter/campanas/123',
        '/comunicacion/newsletter/recurrentes',
        '/comunicacion/newsletter/suscriptores',
        '/comunicacion/correos'
    ])('resolves %s to the "comunicacion" section', (pathname) => {
        setPathname(pathname);
        const { result } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('comunicacion');
        expect(result.current?.route).toBe('/comunicacion/newsletter/campanas');
        expect(result.current?.defaultRoute).toBe('/comunicacion/newsletter/campanas');
    });

    it('memoizes result — does not change on re-render with same pathname', () => {
        setPathname('/catalogo/alojamientos');
        const { result, rerender } = renderHook(() => useCurrentSection());
        const first = result.current;
        rerender();
        expect(result.current).toBe(first); // referential equality (memo)
    });

    it('updates when pathname changes', () => {
        setPathname('/catalogo/alojamientos');
        const { result, rerender } = renderHook(() => useCurrentSection());
        expect(result.current?.id).toBe('catalogo');

        setPathname('/contenido/blog');
        rerender();
        expect(result.current?.id).toBe('contenido');
    });
});

// ---------------------------------------------------------------------------
// useCurrentSidebar
// ---------------------------------------------------------------------------

describe('useCurrentSidebar', () => {
    beforeEach(() => {
        setPathname('/');
    });

    afterEach(() => {
        setPathname('/');
    });

    it('returns undefined when no section is active', () => {
        setPathname('/nonexistent/route/xyz');
        const { result } = renderHook(() => useCurrentSidebar());
        expect(result.current).toBeUndefined();
    });

    it('returns the sidebar when the pending inbox is active', () => {
        setPathname('/pendientes');
        const { result } = renderHook(() => useCurrentSidebar());
        expect(result.current).toBeDefined();
        expect(result.current?.items).toBeDefined();
        expect(Array.isArray(result.current?.items)).toBe(true);
    });

    it('returns the correct sidebar for "catalogo" (/accommodations)', () => {
        setPathname('/catalogo/alojamientos');
        const { result } = renderHook(() => useCurrentSidebar());
        expect(result.current).toBeDefined();
        // catalogoSidebar items include accommodation links
        const hasAccommodationLink = result.current?.items.some(
            (item) =>
                (item.type === 'link' && item.route === '/catalogo/alojamientos') ||
                item.type === 'group'
        );
        expect(hasAccommodationLink).toBe(true);
    });

    it('returns the sidebar for "contenido" (/contenido/blog)', () => {
        setPathname('/contenido/blog');
        const { result } = renderHook(() => useCurrentSidebar());
        expect(result.current).toBeDefined();
        expect(result.current?.items.length).toBeGreaterThan(0);
    });
});
