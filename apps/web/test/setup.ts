/**
 * @file setup.ts
 * @description Global test setup for Vitest + @testing-library/react.
 * Extends expect with jest-dom matchers (toBeInTheDocument, etc.) and
 * polyfills browser APIs missing from jsdom that island components rely on
 * (e.g. IntersectionObserver used by AnimatedCounter and lazy-loaded UI).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
// Type-only: pulls in the `vitest` Assertion augmentation without running
// jest-dom's own `require('vitest')` side effect (see the extend call below).
import type {} from '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { cleanStores } from 'nanostores';
import { afterEach, expect, inject } from 'vitest';
import { resetInFlightAuthMe } from '../src/lib/auth-cache';
import { authClient } from '../src/lib/auth-client';

// vitest 5: `@testing-library/jest-dom/vitest` registers its matchers through a CJS
// `require('vitest')` that resolves to a second copy of vitest, and doing so
// breaks `expect(...).rejects.toThrow(...)` for every test ("got ''"). Registering
// the matchers on this file's own `expect` avoids that second copy.
expect.extend(jestDomMatchers);

// HOS-3164: Testing Library's default `findBy*`/`waitFor` budget is 1000ms, which a
// loaded CI shard (3 forked workers, cold jsdom mounts) can exceed even when the
// awaited work is correct. Raise it ONCE here for every component test instead of
// sprinkling per-test `{ timeout }` numbers. A wait that can never succeed still
// fails, just after 5s instead of 1s; the per-test `testTimeout` (15s) stays the cap.
configure({ asyncUtilTimeout: 5_000 });

// HOS-160 lever D: `fetchAuthMe` shares a module-level in-flight promise to dedup
// concurrent callers. A test that renders an island with a pending `/auth/me`
// fetch leaves that promise set; without this reset, following tests reuse the
// stale promise and never call `fetch`. Clear it after every test.
afterEach(resetInFlightAuthMe);

// HOS-718: `authClient.useSession()` (better-auth/react) mounts a nanostores
// atom whose "last listener unsubscribed" cleanup is debounced by
// `STORE_UNMOUNT_DELAY` (1000ms, see `nanostores/lifecycle`). That delayed
// cleanup is what removes better-auth's `window`-bound storage/focus/online
// listeners. If a component using `useSession()` unmounts near the end of a
// test FILE, that debounced cleanup can still be pending when Vitest tears
// down jsdom for the file — the orphaned `setTimeout` then fires against a
// `window` that no longer exists:
//   ReferenceError: window is not defined
//     at Object.cleanupBroadcastSetup  better-auth/dist/client/broadcast-channel.mjs
// Because the throw happens inside an orphaned `Timeout`, it belongs to no
// test — vitest reports it under `Errors` (not a test failure) while the
// process still exits 1, tumbling a random `hospeda-web` CI shard.
// `cleanStores()` is nanostores' own testing helper for exactly this: it
// forces the debounced cleanup to run synchronously, right now, while
// `window` is still alive, instead of leaving it pending past teardown.
afterEach(() => {
    cleanStores(authClient.$store.atoms.session);
});

// HOS-160 lever A / HOS-369 Wave D: client islands read their translations from
// `window.__HOSPEDA_I18N__` via `@/lib/i18n` instead of importing the full
// catalog. In production that global is assigned by the hashed, immutable
// `/i18n/<locale>.<hash>.js` script the page links from <head>. Vitest runs in
// client mode (`import.meta.env.SSR === false`), so `createTranslations` follows
// that same path; without the global every key would resolve to `[MISSING: …]`.
//
// The global is keyed BY LOCALE, so serving every locale lets a test render
// whichever one it needs (production ships exactly one locale per page; tests
// exercise es/en/pt).
//
// HOS-2809 T-8.3: the catalog is loaded LAZILY. `test/global-setup-i18n.ts`
// writes one `<locale>.json` per locale once per run; the proxy below reads a
// locale's file the first time a test looks that locale up, and caches it for
// the rest of the file. A file that renders no text never pays for the
// catalog, which used to be imported eagerly here by every test file.
//
// A test that assigns its own `window.__HOSPEDA_I18N__` (for example `{}`)
// replaces the proxy for that file, exactly as before.
//
// Nothing is appended to the DOM: a global cannot be matched by component tests
// that assert on `body`/container text, which the old ~630 KB inline JSON blob
// could (hence its deliberate placement in <head> back then).
if (typeof window !== 'undefined' && !window.__HOSPEDA_I18N__) {
    window.__HOSPEDA_I18N__ = createLazyCatalog();
}

/**
 * Builds the lazily populated `window.__HOSPEDA_I18N__` object.
 *
 * Reads and trap-checks only the locales `test/global-setup-i18n.ts` wrote, so a
 * lookup of an unknown key (a symbol, `then`, a typo) never touches the disk.
 *
 * @returns A locale-keyed catalog that loads each locale on first access.
 */
function createLazyCatalog(): Record<string, Record<string, string>> {
    const catalogDir = inject('webI18nCatalogDir');
    const knownLocales = new Set(inject('webI18nLocales'));
    const loaded: Record<string, Record<string, string>> = {};

    const ensureLoaded = (locale: string): void => {
        if (!(locale in loaded) && knownLocales.has(locale)) {
            loaded[locale] = JSON.parse(
                readFileSync(join(catalogDir, `${locale}.json`), 'utf8')
            ) as Record<string, string>;
        }
    };

    return new Proxy(loaded, {
        get(target, key, receiver) {
            if (typeof key === 'string') ensureLoaded(key);
            return Reflect.get(target, key, receiver);
        },
        has(target, key) {
            if (typeof key === 'string') ensureLoaded(key);
            return Reflect.has(target, key);
        },
        ownKeys(target) {
            for (const locale of knownLocales) ensureLoaded(locale);
            return Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, key) {
            if (typeof key === 'string') ensureLoaded(key);
            return Reflect.getOwnPropertyDescriptor(target, key);
        }
    });
}

// jsdom does not implement IntersectionObserver; provide a minimal mock so
// islands like AnimatedCounter can mount inside vitest without throwing.
if (typeof globalThis.IntersectionObserver === 'undefined') {
    class MockIntersectionObserver {
        readonly root: Element | null = null;
        readonly rootMargin: string = '';
        readonly thresholds: ReadonlyArray<number> = [];
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
        takeRecords(): IntersectionObserverEntry[] {
            return [];
        }
    }
    (
        globalThis as unknown as { IntersectionObserver: typeof MockIntersectionObserver }
    ).IntersectionObserver = MockIntersectionObserver;
}

// jsdom also lacks `window.matchMedia`. Several islands consult it for
// responsive behaviour (TestimonialsCarousel reads `prefers-reduced-motion`,
// SearchBar uses media queries for the destinations panel, etc.). Tests fail
// with `window.matchMedia is not a function` without this shim. The mock
// always reports "no match"; tests that need a specific media-query result
// override it locally with `vi.spyOn(window, 'matchMedia')`.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'undefined') {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query: string) => ({
            matches: false,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false
        })
    });
}

// recharts ResponsiveContainer uses ResizeObserver which jsdom does not provide.
if (typeof globalThis.ResizeObserver === 'undefined') {
    class MockResizeObserver {
        readonly root: Element | null = null;
        readonly rootMargin: string = '';
        readonly thresholds: ReadonlyArray<number> = [];
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
        takeRecords(): ResizeObserverEntry[] {
            return [];
        }
    }
    (globalThis as unknown as { ResizeObserver: typeof MockResizeObserver }).ResizeObserver =
        MockResizeObserver;
}

// Prosemirror-view (used by TipTap) calls getClientRects() on DOM elements
// during selection rendering. jsdom does not implement this method.
if (typeof Element !== 'undefined' && !Element.prototype.getClientRects) {
    Element.prototype.getClientRects = () => [] as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as DOMRectList;
}

// Leaflet and Prosemirror call elementFromPoint() and getBoundingClientRect()
// on DOM elements. jsdom does not implement these methods properly.
if (typeof document !== 'undefined') {
    if (!document.elementFromPoint) {
        document.elementFromPoint = () => document.createElement('div');
    }
}
// Mock getBoundingClientRect on Element.prototype — prosemirror-view calls it
// on arbitrary DOM targets during selection rendering and scroll-to-selection.
if (typeof Element !== 'undefined') {
    Element.prototype.getBoundingClientRect = () =>
        ({
            top: 0,
            left: 0,
            bottom: 0,
            right: 0,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            toJSON: () => ({})
        }) as DOMRect;
}
