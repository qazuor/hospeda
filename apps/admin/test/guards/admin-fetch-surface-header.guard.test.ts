/**
 * Guard: every admin call to the API goes through `adminFetch` (HOS-2766 AC-17).
 *
 * The web and the admin keep independent Better Auth sessions on the same API.
 * For `/api/v1/protected/*` and `/api/v1/public/auth/me` the route alone cannot
 * tell the two apps apart, so the admin must send `x-hospeda-surface: admin`
 * on every request. `src/lib/api/admin-fetch.ts` is the one place that adds
 * it. A bare `fetch(` anywhere else would silently read the WEB session of the
 * same browser — exactly the cross-account bug this spec removes.
 *
 * What the guard sees: every call expression whose callee is the identifier
 * `fetch`, or `window.fetch` / `globalThis.fetch` / `self.fetch`, in
 * `apps/admin/src/**\/*.{ts,tsx}` (parsed with the TypeScript compiler, so
 * comments, strings and a method NAMED `fetch` — like the server entry's
 * `async fetch(request)` — are not calls and do not count).
 *
 * Allowlisted on purpose: calls that never reach the Hospeda API (third-party
 * origins). Adding the surface header or the admin cookie there would be wrong:
 * the custom header forces a CORS preflight the third party does not answer,
 * and the admin cookie must never leave for another origin. Each entry must
 * still contain a call, so a stale entry fails too.
 *
 * Blind spots (NOT seen by this guard):
 * - aliases: `const f = fetch; f(url)`, destructuring, passing `fetch` as a value;
 * - computed access: `window['fetch'](url)`, `Reflect.apply(fetch, ...)`;
 * - other transports: `XMLHttpRequest`, `EventSource`, `navigator.sendBeacon`,
 *   `WebSocket`;
 * - third-party libraries that call `fetch` internally (the Better Auth client
 *   needs no header: its base path is already the admin instance's);
 * - test files under `src/` (`__tests__/`, `*.test.ts(x)`), which never ship.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC_DIR = resolve(__dirname, '../../src');

/** The single module allowed to call `fetch` for the Hospeda API. */
const OWNER_FILE = 'lib/api/admin-fetch.ts';

/** Calls that never reach the Hospeda API, with the reason they stay raw. */
const THIRD_PARTY_ALLOWLIST: Readonly<Record<string, string>> = {
    'components/entity-form/views/GalleryViewField.tsx':
        'downloads an image from its CDN URL (Cloudinary), not the API',
    'components/entity-form/views/ImageViewField.tsx':
        'downloads an image from its CDN URL (Cloudinary), not the API',
    'components/entity-form/fields/nominatim-geocoding.ts':
        'OpenStreetMap Nominatim geocoding, a third-party origin'
};

/** Time budget for the full-tree scan; the vitest default (5s) is too tight on CI. */
const SCAN_TIMEOUT_MS = 60_000;

/** Receivers whose `.fetch(...)` is the global fetch. */
const GLOBAL_RECEIVERS = new Set(['window', 'globalThis', 'self']);

type Finding = { readonly line: number; readonly text: string };

/**
 * Finds every bare `fetch(` call in a source text.
 *
 * @param params - RO: `{ source, fileName }`.
 * @returns One finding per call, with its 1-based line.
 */
function findBareFetchCalls({
    source,
    fileName
}: {
    readonly source: string;
    readonly fileName: string;
}): Finding[] {
    const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
    const findings: Finding[] = [];

    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const isBare = ts.isIdentifier(callee) && callee.text === 'fetch';
            const isGlobalMember =
                ts.isPropertyAccessExpression(callee) &&
                callee.name.text === 'fetch' &&
                ts.isIdentifier(callee.expression) &&
                GLOBAL_RECEIVERS.has(callee.expression.text);
            if (isBare || isGlobalMember) {
                const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
                findings.push({ line: line + 1, text: callee.getText(file) });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return findings;
}

/**
 * Lists the shipped `.ts`/`.tsx` files under `apps/admin/src`.
 *
 * @param dir - Directory to walk.
 * @returns Absolute paths, without tests and generated output.
 */
function listShippedSourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
            return entry === '__tests__' ? [] : listShippedSourceFiles(path);
        }
        if (entry === 'routeTree.gen.ts' || /\.test\.tsx?$/.test(entry)) return [];
        return /\.tsx?$/.test(entry) ? [path] : [];
    });
}

describe('findBareFetchCalls (the detector itself)', () => {
    it('flags a bare fetch call and the global-member forms', () => {
        const source = [
            "await fetch('/api/v1/protected/x');",
            "await window.fetch('/a');",
            "await globalThis.fetch('/b');",
            "await self.fetch('/c');"
        ].join('\n');

        expect(findBareFetchCalls({ source, fileName: 'x.ts' }).map((f) => f.line)).toEqual([
            1, 2, 3, 4
        ]);
    });

    it('ignores comments, strings, method declarations and other callees', () => {
        const source = [
            '// fetch(url) in a comment',
            "const s = 'fetch(url)';",
            'export default { async fetch(request: Request) { return request; } };',
            'refetch(); prefetch(); queryClient.fetchQuery({});',
            "adminFetch({ url: '/x' });"
        ].join('\n');

        expect(findBareFetchCalls({ source, fileName: 'x.tsx' })).toEqual([]);
    });
});

describe('HOS-2766 guard — no fetch( outside admin-fetch.ts', () => {
    const files = listShippedSourceFiles(SRC_DIR);
    const relativeOf = (file: string): string => relative(SRC_DIR, file).split('\\').join('/');

    it('scans the admin source tree (the walker is not vacuous)', () => {
        expect(files.length).toBeGreaterThan(100);
        expect(files.map(relativeOf)).toContain(OWNER_FILE);
    });

    it('the owner module still calls fetch (the anchor exists)', () => {
        const source = readFileSync(join(SRC_DIR, OWNER_FILE), 'utf8');
        expect(
            findBareFetchCalls({ source, fileName: OWNER_FILE }).length,
            'admin-fetch.ts no longer calls fetch — this guard protects nothing.'
        ).toBeGreaterThan(0);
    });

    it('every allowlisted third-party file still calls fetch (no stale entries)', () => {
        for (const path of Object.keys(THIRD_PARTY_ALLOWLIST)) {
            const source = readFileSync(join(SRC_DIR, path), 'utf8');
            expect(
                findBareFetchCalls({ source, fileName: path }).length,
                `${path} is allowlisted but has no fetch call any more; remove the entry.`
            ).toBeGreaterThan(0);
        }
    });

    it(
        'no other admin module calls fetch directly',
        () => {
            const offenders = files.flatMap((file) => {
                const path = relativeOf(file);
                if (path === OWNER_FILE || path in THIRD_PARTY_ALLOWLIST) return [];
                const source = readFileSync(file, 'utf8');
                return findBareFetchCalls({ source, fileName: path }).map(
                    (finding) => `${path}:${finding.line} (${finding.text})`
                );
            });

            expect(
                offenders,
                `A bare fetch( skips the x-hospeda-surface header, so the API reads the WEB session of the same browser (HOS-2766). Use adminFetch({ url, init }) from '@/lib/api/admin-fetch'. For a third-party origin, add the file to THIRD_PARTY_ALLOWLIST with its reason. Offenders: ${offenders.join(', ')}`
            ).toEqual([]);
            // Parses every admin source file with the TypeScript compiler: slow on a
            // loaded CI runner, so it gets an explicit budget instead of the 5s default.
        },
        SCAN_TIMEOUT_MS
    );
});
