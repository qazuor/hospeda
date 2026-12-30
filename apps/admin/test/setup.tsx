/**
 * Test setup file for Vitest in Admin app
 * Configures test environment and global mocks for React components
 */

import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
// Type-only: provides the `vitest` Assertion augmentation without jest-dom's own
// `require('vitest')` side effect, which breaks `rejects.toThrow` on vitest 5.
import type {} from '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeAll, expect, vi } from 'vitest';
import { invalidateAuthSession } from '../src/lib/auth-session-cache';

// vitest 5: register jest-dom on this file's own `expect`; the '/vitest' entry breaks `rejects.toThrow`.
expect.extend(jestDomMatchers);

// Same budget as `apps/web/test/setup.ts` (HOS-3164): the default second for `findBy*` and
// `waitFor` is not enough for a cold mount on a loaded CI shard. A wait that can never succeed
// still fails, just later; the per-test `testTimeout` stays the cap.
configure({ asyncUtilTimeout: 5_000 });

// Inject required Vite env vars into import.meta.env for test environment.
// These are accessed by validateAdminEnv() in src/env.ts via import.meta.env.
// Setting them here prevents "Environment validation failed" errors in tests
// that indirectly import components which access env (e.g. EntityCreateContent).
Object.assign(import.meta.env, {
    VITE_ADMIN_URL: 'http://localhost:3000',
    VITE_API_URL: 'http://localhost:3001',
    VITE_SITE_URL: 'http://localhost:4321',
    HOSPEDA_API_URL: 'http://localhost:3001',
    VITE_BETTER_AUTH_URL: 'http://localhost:3001'
});

beforeAll(() => {
    // Setup test environment
    process.env.NODE_ENV = 'test';
});

// HOS-2809 T-8.4: MSW is opt-in. A file that intercepts requests calls
// `setupMsw()` from `test/helpers/setup-msw.ts`; the server is no longer built and
// started here for every test file.
afterEach(() => {
    // The panel keeps the session in module memory: one test must not lend it to the next.
    invalidateAuthSession();
    cleanup();
    vi.clearAllMocks();
});

// Radix UI PointerEvent polyfill for JSDOM (ref: radix-ui/primitives#1822)
class MockPointerEvent extends Event {
    readonly button: number;
    readonly ctrlKey: boolean;
    readonly pointerType: string;

    constructor(type: string, props: PointerEventInit = {}) {
        super(type, props);
        this.button = props.button ?? 0;
        this.ctrlKey = props.ctrlKey ?? false;
        this.pointerType = props.pointerType ?? 'mouse';
    }
}

// HOS-2809 T-8.2: this setup also serves the `unit-node` project, where there is
// no `window`. The DOM polyfills below apply only under jsdom.
const hasDom = typeof window !== 'undefined';

if (hasDom) {
    window.PointerEvent = MockPointerEvent as any;
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
}

// Tiptap v3 measures selection coordinates via getClientRects when an editor
// command calls focus()/scrollIntoView. JSDOM implements getBoundingClientRect
// (a zero rect) but not getClientRects, so real editor dispatches throw
// `target.getClientRects is not a function`. Returning an empty list makes
// ProseMirror fall back to getBoundingClientRect, which JSDOM supports.
const emptyDomRectList = () => ({ length: 0, item: () => null }) as unknown as DOMRectList;
if (hasDom && !window.HTMLElement.prototype.getClientRects) {
    window.HTMLElement.prototype.getClientRects = emptyDomRectList;
}
if (typeof Range !== 'undefined') {
    if (!Range.prototype.getClientRects) {
        Range.prototype.getClientRects = emptyDomRectList;
    }
    if (!Range.prototype.getBoundingClientRect) {
        Range.prototype.getBoundingClientRect = () => new DOMRect();
    }
}

// ResizeObserver polyfill for JSDOM (required by Radix UI Switch, Popover, etc.)
global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
};

global.IntersectionObserver = class IntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly scrollMargin = '0px';
    readonly thresholds = [0];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }
};

// Mock Better Auth React client
vi.mock('better-auth/react', () => {
    const mockSession = {
        user: {
            id: 'test_user_id',
            name: 'Test User',
            email: 'test@example.com',
            emailVerified: true,
            image: null,
            role: 'USER',
            createdAt: new Date(),
            updatedAt: new Date()
        },
        session: {
            id: 'test_session_id',
            userId: 'test_user_id',
            token: 'test-session-token',
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        }
    };

    return {
        createAuthClient: vi.fn(() => ({
            useSession: vi.fn(() => ({
                data: mockSession,
                isPending: false,
                error: null
            })),
            signIn: {
                email: vi.fn().mockResolvedValue({ data: mockSession, error: null }),
                social: vi.fn().mockResolvedValue({})
            },
            signUp: {
                email: vi.fn().mockResolvedValue({ data: mockSession, error: null })
            },
            signOut: vi.fn().mockResolvedValue({}),
            getSession: vi.fn().mockResolvedValue(mockSession)
        }))
    };
});

// Mock TanStack Router
vi.mock('@tanstack/react-router', () => ({
    // The unsaved changes guard of the entity pages asks for it.
    useBlocker: () => ({ status: 'idle' }),
    useRouter: () => ({
        navigate: vi.fn(),
        history: {
            push: vi.fn(),
            replace: vi.fn()
        }
    }),
    useNavigate: () => vi.fn(),
    useSearch: () => ({ page: 1, pageSize: 20 }),
    useParams: () => ({}),
    useLocation: () => ({ pathname: '/', search: '', hash: '' }),
    useRouterState: () => ({ location: { pathname: '/', search: '', hash: '' } }),
    Link: ({ children, to, ...props }: Record<string, unknown>) => {
        return (
            <a
                href={to as string}
                {...props}
            >
                {children as React.ReactNode}
            </a>
        );
    },
    Outlet: () => null,
    createRouter: vi.fn(),
    createRoute: vi.fn(),
    createRootRoute: vi.fn(),
    createLazyFileRoute:
        (_path: string) =>
        (routeOptions: {
            component: React.ComponentType;
            pendingComponent?: React.ComponentType;
            [key: string]: unknown;
        }) => ({
            options: routeOptions
        }),
    createFileRoute:
        (_path: string) =>
        (routeOptions: {
            component: React.ComponentType;
            pendingComponent?: React.ComponentType;
            [key: string]: unknown;
        }) => ({
            options: routeOptions,
            useSearch: vi.fn(() => ({ page: 1, pageSize: 20 })),
            useParams: vi.fn(() => ({})),
            useLoaderData: vi.fn(() => null)
        })
}));

// Global mock for @repo/icons using a plain object (no Proxy).
// Enumerates all icon names used across the admin app.
// NOTE: Do NOT use a Proxy as the vi.mock factory return value — it causes
// vitest's module registry to hang when traversing module dependencies.
vi.mock('@repo/icons', () => {
    const stub =
        (name: string) =>
        (props: Record<string, unknown>): React.ReactElement => (
            <span
                data-testid={`icon-${name}`}
                aria-hidden="true"
                {...props}
            />
        );
    return {
        // Size constants used by Icon.tsx
        ICON_SIZES: { xs: 12, sm: 16, md: 20, lg: 24, xl: 32, '2xl': 40 },
        // Entity icons
        AccommodationIcon: stub('AccommodationIcon'),
        getAccommodationTypeIcon: () => stub('AccommodationIcon'),
        AttractionIcon: stub('AttractionIcon'),
        getAttractionIcon: () => stub('AttractionIcon'),
        DestinationIcon: stub('DestinationIcon'),
        EventIcon: stub('EventIcon'),
        EventLocationIcon: stub('EventLocationIcon'),
        EventOrganizerIcon: stub('EventOrganizerIcon'),
        PostIcon: stub('PostIcon'),
        PostSponsorIcon: stub('PostSponsorIcon'),
        // System icons
        ActivityIcon: stub('ActivityIcon'),
        AddIcon: stub('AddIcon'),
        AdminIcon: stub('AdminIcon'),
        AlertCircleIcon: stub('AlertCircleIcon'),
        AlertTriangleIcon: stub('AlertTriangleIcon'),
        AnalyticsIcon: stub('AnalyticsIcon'),
        BarChartIcon: stub('BarChartIcon'),
        BellIcon: stub('BellIcon'),
        BoldIcon: stub('BoldIcon'),
        BreadcrumbsIcon: stub('BreadcrumbsIcon'),
        BuildingIcon: stub('BuildingIcon'),
        BuildingsIcon: stub('BuildingsIcon'),
        CalendarIcon: stub('CalendarIcon'),
        CancelIcon: stub('CancelIcon'),
        ChatIcon: stub('ChatIcon'),
        CompassIcon: stub('CompassIcon'),
        SparkleIcon: stub('SparkleIcon'),
        StarIcon: stub('StarIcon'),
        ArrowRightIcon: stub('ArrowRightIcon'),
        TrendingDownIcon: stub('TrendingDownIcon'),
        CheckCircleIcon: stub('CheckCircleIcon'),
        CheckIcon: stub('CheckIcon'),
        CheckInIcon: stub('CheckInIcon'),
        CheckOutIcon: stub('CheckOutIcon'),
        ChevronDownIcon: stub('ChevronDownIcon'),
        ChevronLeftIcon: stub('ChevronLeftIcon'),
        ChevronRightIcon: stub('ChevronRightIcon'),
        ChevronsUpDownIcon: stub('ChevronsUpDownIcon'),
        ChevronUpIcon: stub('ChevronUpIcon'),
        CircleIcon: stub('CircleIcon'),
        ClockIcon: stub('ClockIcon'),
        CloseIcon: stub('CloseIcon'),
        ConfirmIcon: stub('ConfirmIcon'),
        ContentIcon: stub('ContentIcon'),
        CopyIcon: stub('CopyIcon'),
        CrownIcon: stub('CrownIcon'),
        CouponsIcon: stub('CouponsIcon'),
        CreditCardIcon: stub('CreditCardIcon'),
        DashboardIcon: stub('DashboardIcon'),
        DebugIcon: stub('DebugIcon'),
        DeleteIcon: stub('DeleteIcon'),
        DollarSignIcon: stub('DollarSignIcon'),
        DownloadIcon: stub('DownloadIcon'),
        DropdownIcon: stub('DropdownIcon'),
        EditIcon: stub('EditIcon'),
        EmailIcon: stub('EmailIcon'),
        ExportIcon: stub('ExportIcon'),
        ExternalLinkIcon: stub('ExternalLinkIcon'),
        EyeIcon: stub('EyeIcon'),
        EyeOffIcon: stub('EyeOffIcon'),
        FileTextIcon: stub('FileTextIcon'),
        FilterIcon: stub('FilterIcon'),
        FirstPageIcon: stub('FirstPageIcon'),
        FullscreenIcon: stub('FullscreenIcon'),
        GlobeIcon: stub('GlobeIcon'),
        GridIcon: stub('GridIcon'),
        GripVerticalIcon: stub('GripVerticalIcon'),
        HomeIcon: stub('HomeIcon'),
        ImageIcon: stub('ImageIcon'),
        ImportIcon: stub('ImportIcon'),
        InfoIcon: stub('InfoIcon'),
        ItalicIcon: stub('ItalicIcon'),
        LastPageIcon: stub('LastPageIcon'),
        LinkIcon: stub('LinkIcon'),
        ListIcon: stub('ListIcon'),
        ListOrderedIcon: stub('ListOrderedIcon'),
        LoaderIcon: stub('LoaderIcon'),
        LocationIcon: stub('LocationIcon'),
        MailIcon: stub('MailIcon'),
        MapIcon: stub('MapIcon'),
        MenuIcon: stub('MenuIcon'),
        MetricsIcon: stub('MetricsIcon'),
        MoreHorizontalIcon: stub('MoreHorizontalIcon'),
        MousePointerClickIcon: stub('MousePointerClickIcon'),
        NextIcon: stub('NextIcon'),
        NotificationIcon: stub('NotificationIcon'),
        OffersIcon: stub('OffersIcon'),
        PackageIcon: stub('PackageIcon'),
        PermissionsIcon: stub('PermissionsIcon'),
        PhoneIcon: stub('PhoneIcon'),
        PlayIcon: stub('PlayIcon'),
        PowerIcon: stub('PowerIcon'),
        PowerOffIcon: stub('PowerOffIcon'),
        PreviousIcon: stub('PreviousIcon'),
        PriceIcon: stub('PriceIcon'),
        PrintIcon: stub('PrintIcon'),
        PromotionsIcon: stub('PromotionsIcon'),
        // HOS-981. This stub list is a hand-maintained inventory of @repo/icons:
        // an icon missing here resolves to `undefined` under test, so the nav
        // entry renders iconless and `nav-icon-map.test.ts` fails on it.
        QrCodeIcon: stub('QrCodeIcon'),
        ReceiptIcon: stub('ReceiptIcon'),
        RefreshIcon: stub('RefreshIcon'),
        ReportsIcon: stub('ReportsIcon'),
        RolesIcon: stub('RolesIcon'),
        RotateCcwIcon: stub('RotateCcwIcon'),
        SaveIcon: stub('SaveIcon'),
        SearchIcon: stub('SearchIcon'),
        SectionIcon: stub('SectionIcon'),
        SettingsIcon: stub('SettingsIcon'),
        ShareIcon: stub('ShareIcon'),
        ShieldAlertIcon: stub('ShieldAlertIcon'),
        ShieldIcon: stub('ShieldIcon'),
        SortIcon: stub('SortIcon'),
        StatisticsIcon: stub('StatisticsIcon'),
        TagsIcon: stub('TagsIcon'),
        TrendingUpIcon: stub('TrendingUpIcon'),
        UnderlineIcon: stub('UnderlineIcon'),
        UploadIcon: stub('UploadIcon'),
        UserIcon: stub('UserIcon'),
        UsersIcon: stub('UsersIcon'),
        UsersManagementIcon: stub('UsersManagementIcon'),
        UserSwitchIcon: stub('UserSwitchIcon'),
        ViewAllIcon: stub('ViewAllIcon'),
        WebhookIcon: stub('WebhookIcon'),
        XCircleIcon: stub('XCircleIcon'),
        ZoomInIcon: stub('ZoomInIcon'),
        // Additional icons discovered during SPEC-209 T-005 (healthz test import chain)
        AddressIcon: stub('AddressIcon'),
        AlertsIcon: stub('AlertsIcon'),
        AudioIcon: stub('AudioIcon'),
        ConfigurationIcon: stub('ConfigurationIcon'),
        CurrentIcon: stub('CurrentIcon'),
        DarkThemeIcon: stub('DarkThemeIcon'),
        DateIcon: stub('DateIcon'),
        DocumentIcon: stub('DocumentIcon'),
        FacebookIcon: stub('FacebookIcon'),
        FallbackIcon: stub('FallbackIcon'),
        FavoriteIcon: stub('FavoriteIcon'),
        FieldHelpIcon: stub('FieldHelpIcon'),
        GalleryIcon: stub('GalleryIcon'),
        HamburgerIcon: stub('HamburgerIcon'),
        InstagramIcon: stub('InstagramIcon'),
        ItemIcon: stub('ItemIcon'),
        LightThemeIcon: stub('LightThemeIcon'),
        LinkedInIcon: stub('LinkedInIcon'),
        LockIcon: stub('LockIcon'),
        LogoutIcon: stub('LogoutIcon'),
        LogsIcon: stub('LogsIcon'),
        MinimizeIcon: stub('MinimizeIcon'),
        MinusIcon: stub('MinusIcon'),
        MonitorIcon: stub('MonitorIcon'),
        MoonIcon: stub('MoonIcon'),
        NewsletterIcon: stub('NewsletterIcon'),
        OptionIcon: stub('OptionIcon'),
        PaletteIcon: stub('PaletteIcon'),
        PdfIcon: stub('PdfIcon'),
        PermissionIcon: stub('PermissionIcon'),
        PhIcon: stub('PhIcon'),
        PoolIcon: stub('PoolIcon'),
        PostSponsorshipIcon: stub('PostSponsorshipIcon'),
        QuotesIcon: stub('QuotesIcon'),
        ShoppingCartIcon: stub('ShoppingCartIcon'),
        SunIcon: stub('SunIcon'),
        SynchronizeIcon: stub('SynchronizeIcon'),
        TagIcon: stub('TagIcon'),
        TiktokIcon: stub('TiktokIcon'),
        TriggerIcon: stub('TriggerIcon'),
        TypeIcon: stub('TypeIcon'),
        VideoIcon: stub('VideoIcon'),
        WhatsappIcon: stub('WhatsappIcon'),
        WifiIcon: stub('WifiIcon'),
        YoutubeIcon: stub('YoutubeIcon'),
        ZoomOutIcon: stub('ZoomOutIcon')
    };
});

// Mock @repo/icons/resolver — used by the lazily-loaded IconNameCell
vi.mock('@repo/icons/resolver', () => ({
    resolveIcon: ({ iconName }: { iconName: string }) => {
        const stub =
            (name: string) =>
            (props: Record<string, unknown>): React.ReactElement => (
                <span
                    data-testid={`icon-${name}`}
                    aria-hidden="true"
                    {...props}
                />
            );
        // Return a stub component for known icon names, undefined for unknown
        if (typeof iconName === 'string' && iconName.endsWith('Icon')) {
            return stub(iconName);
        }
        return undefined;
    },
    ICON_MAP: {}
}));

// Mock useTranslations — returns translation keys as-is for test assertions
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string, _count: number) => key,
        locale: 'es'
    })
}));

// Mock RoutePermissionGuard — always renders children (guard tested separately)
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));

// Mock useAuthContext — provides authenticated ADMIN user for page tests.
// HOS-296: `roles` (a set) replaces the former single `role` scalar.
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: {
            id: 'test_user_id',
            name: 'Test User',
            email: 'test@example.com',
            roles: ['ADMIN']
        },
        isAuthenticated: true,
        isLoading: false
    })
}));
