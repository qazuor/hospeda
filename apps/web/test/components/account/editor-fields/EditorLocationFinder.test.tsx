import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    EditorLocationFinder,
    resolveSearchStatus
} from '@/components/account/editor-fields/EditorLocationFinder';
import { createT } from '@/lib/i18n';

const geocoding = vi.hoisted(() => ({
    search: {
        suggestions: [] as readonly unknown[],
        isLoading: false,
        error: null as string | null,
        searchedQuery: null as string | null
    },
    reverseError: null as string | null
}));

vi.mock('@/hooks/useGeocoding', () => ({
    useGeocodingSearch: () => geocoding.search,
    useGeocodingReverse: ({ enabled }: { readonly enabled: boolean }) => ({
        suggestion: enabled && !geocoding.reverseError ? { label: 'Mitre 100' } : null,
        error: enabled ? geocoding.reverseError : null
    })
}));

beforeEach(() => {
    geocoding.search = { suggestions: [], isLoading: false, error: null, searchedQuery: null };
    geocoding.reverseError = null;
});

describe('EditorLocationFinder notices', () => {
    it('does not duplicate the parent section no-pin notice', () => {
        render(
            <EditorLocationFinder
                locale="es"
                idPrefix="acc"
                pin={null}
                onFound={vi.fn()}
            />
        );
        expect(
            screen.queryByText(createT('es')('host.properties.editor.location.pinNotSet'))
        ).toBeNull();
    });

    it('uses an informational kit Alert for the reverse-geocoded address', () => {
        render(
            <EditorLocationFinder
                locale="es"
                idPrefix="acc"
                pin={{ lat: -32.5, lng: -58.2 }}
                onFound={vi.fn()}
            />
        );
        expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'info');
        expect(screen.getByRole('status')).toHaveTextContent('Mitre 100');
    });
});

describe('EditorLocationFinder search feedback (HOS-2203)', () => {
    const t = createT('es');
    const noResults = t('host.properties.editor.location.searchNoResults');
    const unavailable = t('host.properties.editor.location.searchUnavailable');

    const renderFinder = (pin: { lat: number; lng: number } | null = null) =>
        render(
            <EditorLocationFinder
                locale="es"
                idPrefix="acc"
                pin={pin}
                onFound={vi.fn()}
            />
        );

    it('says nothing before any search has finished', () => {
        renderFinder();
        expect(screen.queryByText(noResults)).toBeNull();
        expect(screen.queryByText(unavailable)).toBeNull();
    });

    it('says "not found" once the typed text was searched and came back empty', () => {
        geocoding.search = {
            suggestions: [],
            isLoading: false,
            error: null,
            searchedQuery: 'zzqxwv 99999'
        };
        renderFinder();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'zzqxwv 99999' } });
        expect(screen.getByText(noResults)).toBeInTheDocument();
        expect(screen.queryByText(unavailable)).toBeNull();
    });

    it('says the search is down, never "not found", when the request failed', () => {
        geocoding.search = {
            suggestions: [],
            isLoading: false,
            error: 'Geocoding request failed: 503',
            searchedQuery: null
        };
        renderFinder();
        expect(screen.getByText(unavailable)).toBeInTheDocument();
        expect(screen.queryByText(noResults)).toBeNull();
    });

    it('says the pin address could not be read when reverse geocoding failed', () => {
        geocoding.reverseError = 'Reverse geocoding failed: 503';
        renderFinder({ lat: -32.5, lng: -58.2 });
        expect(
            screen.getByText(t('host.properties.editor.location.reverseUnavailable'))
        ).toBeInTheDocument();
    });
});

describe('resolveSearchStatus', () => {
    const base = {
        query: 'zzqxwv 99999',
        isLoading: false,
        searchError: null,
        searchedQuery: 'zzqxwv 99999',
        resultCount: 0
    } as const;

    it('reports no results once a search for exactly the typed text came back empty', () => {
        expect(resolveSearchStatus(base)).toBe('noResults');
    });

    it('stays silent while a newer text has not been searched yet', () => {
        expect(resolveSearchStatus({ ...base, query: 'zzqxwv 999990' })).toBeNull();
    });

    it('stays silent while loading and when there are results', () => {
        expect(resolveSearchStatus({ ...base, isLoading: true })).toBeNull();
        expect(resolveSearchStatus({ ...base, resultCount: 2 })).toBeNull();
    });

    it('reports the search as down when the request failed', () => {
        expect(resolveSearchStatus({ ...base, searchError: 'boom', searchedQuery: null })).toBe(
            'unavailable'
        );
    });
});
