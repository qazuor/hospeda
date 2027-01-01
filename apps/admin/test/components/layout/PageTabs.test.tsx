/**
 * Tests for PageTabs Component
 *
 * Tests the page-level tab navigation (Level 3):
 * 1. Renders tabs from config
 * 2. Shows active state for current path
 * 3. Uses basePath for URL construction
 * 4. Supports labelKey translation
 * 5. Accessibility attributes
 */

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabConfig } from '@/lib/sections/types';

// Track current pathname for tests
let mockPathname = '/catalogo/alojamientos/123';

// Mock TanStack Router
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        children,
        className,
        role,
        ...props
    }: {
        to: string;
        children: ReactNode;
        className?: string;
        role?: string;
    }) => (
        <a
            href={to}
            className={className}
            role={role}
            {...props}
        >
            {children}
        </a>
    ),
    useLocation: () => ({ pathname: mockPathname })
}));

// Mock translations
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => {
            const translations: Record<string, string> = {
                'admin-tabs.overview': 'General',
                'admin-tabs.gallery': 'Gallery',
                'admin-tabs.amenities': 'Amenities',
                'admin-tabs.reviews': 'Reviews',
                'admin-tabs.pricing': 'Pricing',
                'admin-tabs.seo': 'SEO',
                'admin-nav.tabs.pageSections': 'Page sections'
            };
            return translations[key] || key;
        }
    })
}));

// Import after mocks
import {
    accommodationTabs,
    destinationTabs,
    eventLocationTabs,
    eventOrganizerTabs,
    eventTabs,
    experienceTabs,
    PageTabs,
    postTabs,
    userTabs,
    venueTabs
} from '@/components/layout/PageTabs';

describe('PageTabs', () => {
    beforeEach(() => {
        mockPathname = '/catalogo/alojamientos/123';
    });

    describe('rendering', () => {
        it('should render tabs from config', () => {
            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'details', label: 'Details', href: '/details' }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/test"
                />
            );

            expect(screen.getByText('Overview')).toBeInTheDocument();
            expect(screen.getByText('Details')).toBeInTheDocument();
        });

        it('should render tabs with labelKey using translations', () => {
            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Fallback', labelKey: 'admin-tabs.overview', href: '' },
                {
                    id: 'gallery',
                    label: 'Fallback',
                    labelKey: 'admin-tabs.gallery',
                    href: '/gallery'
                }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/test"
                />
            );

            expect(screen.getByText('General')).toBeInTheDocument();
            expect(screen.getByText('Gallery')).toBeInTheDocument();
        });

        it('should construct correct hrefs with basePath', () => {
            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'gallery', label: 'Gallery', href: '/gallery' }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/catalogo/alojamientos/123"
                />
            );

            const overviewTab = screen.getByText('Overview').closest('a');
            const galleryTab = screen.getByText('Gallery').closest('a');

            expect(overviewTab).toHaveAttribute('href', '/catalogo/alojamientos/123');
            expect(galleryTab).toHaveAttribute('href', '/catalogo/alojamientos/123/gallery');
        });
    });

    describe('active state', () => {
        it('should mark current tab as active', () => {
            mockPathname = '/catalogo/alojamientos/123';

            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'gallery', label: 'Gallery', href: '/gallery' }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/catalogo/alojamientos/123"
                />
            );

            const overviewTab = screen.getByText('Overview').closest('a');
            expect(overviewTab).toHaveAttribute('aria-selected', 'true');
            expect(overviewTab).toHaveAttribute('aria-current', 'page');
        });

        it('should not mark inactive tabs', () => {
            mockPathname = '/catalogo/alojamientos/123';

            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'gallery', label: 'Gallery', href: '/gallery' }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/catalogo/alojamientos/123"
                />
            );

            const galleryTab = screen.getByText('Gallery').closest('a');
            expect(galleryTab).toHaveAttribute('aria-selected', 'false');
            expect(galleryTab).not.toHaveAttribute('aria-current');
        });

        it('should mark nested route tab as active', () => {
            mockPathname = '/catalogo/alojamientos/123/gallery';

            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'gallery', label: 'Gallery', href: '/gallery' }
            ];

            render(
                <PageTabs
                    tabs={tabs}
                    basePath="/catalogo/alojamientos/123"
                />
            );

            const galleryTab = screen.getByText('Gallery').closest('a');
            expect(galleryTab).toHaveAttribute('aria-selected', 'true');
        });
    });

    describe('accessibility', () => {
        it('should have tablist role on container', () => {
            const tabs: TabConfig[] = [{ id: 'test', label: 'Test', href: '' }];

            render(<PageTabs tabs={tabs} />);

            expect(screen.getByRole('tablist')).toBeInTheDocument();
        });

        it('should have tab role on each tab', () => {
            const tabs: TabConfig[] = [
                { id: 'tab1', label: 'Tab 1', href: '' },
                { id: 'tab2', label: 'Tab 2', href: '/tab2' }
            ];

            render(<PageTabs tabs={tabs} />);

            const tabElements = screen.getAllByRole('tab');
            expect(tabElements).toHaveLength(2);
        });

        it('should have aria-label on container', () => {
            const tabs: TabConfig[] = [{ id: 'test', label: 'Test', href: '' }];

            render(<PageTabs tabs={tabs} />);

            expect(screen.getByRole('tablist')).toHaveAttribute('aria-label', 'Page sections');
        });

        it('should have data-tab-id attribute', () => {
            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '' },
                { id: 'gallery', label: 'Gallery', href: '/gallery' }
            ];

            render(<PageTabs tabs={tabs} />);

            expect(screen.getByText('Overview').closest('a')).toHaveAttribute(
                'data-tab-id',
                'overview'
            );
            expect(screen.getByText('Gallery').closest('a')).toHaveAttribute(
                'data-tab-id',
                'gallery'
            );
        });
    });

    describe('custom className', () => {
        it('should apply custom className to container', () => {
            const tabs: TabConfig[] = [{ id: 'test', label: 'Test', href: '' }];

            const { container } = render(
                <PageTabs
                    tabs={tabs}
                    className="custom-class"
                />
            );

            // className is applied to the outer scrollable wrapper div, not the tablist
            expect(container.firstElementChild).toHaveClass('custom-class');
        });
    });

    describe('pre-defined tab configurations', () => {
        /** One pattern per page file of the panel: `clientes/ajustes-de-cobro.tsx` matches `/clientes/ajustes-de-cobro`. */
        const PANEL_PAGES: readonly RegExp[] = readdirSync(
            resolve(import.meta.dirname, '../../../src/routes/_authed'),
            { recursive: true, encoding: 'utf8' }
        )
            .filter((file) => file.endsWith('.tsx') && !/(^|\/)-|\.test\.|__tests__/.test(file))
            .map((file) => {
                const segments = file
                    .slice(0, -'.tsx'.length)
                    .split(/[/.]/)
                    .filter((part) => part !== 'index')
                    .map((part) => (part.startsWith('$') ? '[^/]+' : part.replace(/_$/, '')));
                return new RegExp(`^/${segments.join('/')}$`);
            });

        it('should export accommodationTabs', () => {
            expect(accommodationTabs).toBeDefined();
            expect(accommodationTabs).toHaveLength(8);
            expect(accommodationTabs.map((t) => t.id)).toEqual([
                'overview',
                'gallery',
                'amenities',
                'reviews',
                'pricing',
                'seo',
                'faqs',
                'occupancy'
            ]);
        });

        it('should export destinationTabs', () => {
            expect(destinationTabs).toBeDefined();
            expect(destinationTabs.map((t) => t.id)).toEqual([
                'overview',
                'reviews',
                'seo',
                'faqs'
            ]);
        });

        it('should export userTabs', () => {
            expect(userTabs).toBeDefined();
            expect(userTabs).toHaveLength(2);
            expect(userTabs.map((t) => t.id)).toEqual(['profile', 'permissions']);
        });

        it.each([
            [eventTabs, '/contenido/eventos/123', ['', '/gallery', '/seo']],
            [eventLocationTabs, '/contenido/lugares/123', ['']],
            [eventOrganizerTabs, '/contenido/organizadores/123', ['', '/contact']]
        ] as const)('renders only live tabs for %j at %s', (tabs, basePath, suffixes) => {
            render(
                <PageTabs
                    tabs={tabs}
                    basePath={basePath}
                />
            );
            expect(screen.getAllByRole('tab').map((tab) => tab.getAttribute('href'))).toEqual(
                suffixes.map((suffix) => `${basePath}${suffix}`)
            );
        });

        it('should export postTabs', () => {
            expect(postTabs).toBeDefined();
            expect(postTabs).toHaveLength(4);
            expect(postTabs.map((t) => t.id)).toEqual(['content', 'gallery', 'seo', 'sponsorship']);
        });

        it('should export venueTabs', () => {
            expect(venueTabs).toBeDefined();
            expect(venueTabs).toHaveLength(4);
            expect(venueTabs.map((t) => t.id)).toEqual(['overview', 'gallery', 'seo', 'reviews']);
        });

        it('should export experienceTabs', () => {
            expect(experienceTabs).toBeDefined();
            expect(experienceTabs).toHaveLength(5);
            expect(experienceTabs.map((t) => t.id)).toEqual([
                'overview',
                'gallery',
                'seo',
                'reviews',
                'departures'
            ]);
        });

        it('links every remaining destination tab to a route that exists (HOS-4181)', () => {
            const basePath = '/catalogo/destinos/test-id';
            for (const tab of destinationTabs) {
                const href = `${basePath}${tab.href}`;
                expect(
                    PANEL_PAGES.some((page) => page.test(href)),
                    `${href} is not a page of the panel`
                ).toBe(true);
            }
        });

        it('links every remaining user tab to a route that exists (HOS-4178)', () => {
            const basePath = '/clientes/usuarios/test-id';
            for (const tab of userTabs) {
                const href = `${basePath}${tab.href}`;
                expect(
                    PANEL_PAGES.some((page) => page.test(href)),
                    `${href} is not a page of the panel`
                ).toBe(true);
            }
        });
    });

    describe('without basePath', () => {
        it('should use href directly when no basePath provided', () => {
            const tabs: TabConfig[] = [
                { id: 'overview', label: 'Overview', href: '/full/path' },
                { id: 'details', label: 'Details', href: '/full/path/details' }
            ];

            render(<PageTabs tabs={tabs} />);

            expect(screen.getByText('Overview').closest('a')).toHaveAttribute('href', '/full/path');
            expect(screen.getByText('Details').closest('a')).toHaveAttribute(
                'href',
                '/full/path/details'
            );
        });
    });
});
