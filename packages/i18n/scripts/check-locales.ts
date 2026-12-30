#!/usr/bin/env tsx

/**
 * @file check-locales.ts
 * @description CI-friendly i18n parity checker.
 *
 * The admin panel is Spanish only (HOS-3674): an `admin-*` namespace has to exist in `es`,
 * and must be absent from `en` and `pt`. The rule is the prefix, not a list,
 * so no web or email namespace can be added to the exception.
 *
 * For every other namespace it validates that:
 *  1) Every JSON namespace present in any locale exists in ALL locales (es/en/pt).
 *  2) Every key present in the reference locale (`es`) is present in `en` and `pt`.
 *  3) Specific SPEC-096 namespaces required for the web app are present in all locales.
 *  4) (Soft) reports keys that are in non-reference locales but missing from `es` (extra keys).
 *  5) No value begins with a bracketed uppercase development marker (H-57). This one also
 *     covers the `es` texts of the panel.
 *
 * Exit codes:
 *  - 0: parity OK
 *  - 1: missing namespace(s) or missing key(s) in any locale
 *
 * Usage:
 *   tsx scripts/check-locales.ts
 *   pnpm --filter @repo/i18n check-locales
 *
 * Environment:
 *   - I18N_CHECK_STRICT_EXTRA=1 → also fail when non-reference locales contain
 *     keys missing from `es` (default: warn only).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOCALES_DIR = resolve(import.meta.dirname, '../src/locales');
const REFERENCE_LOCALE = 'es';
const REQUIRED_LOCALES = ['es', 'en', 'pt'] as const;
type Locale = (typeof REQUIRED_LOCALES)[number];

/** The parsed namespaces of every locale. */
export type LocaleTree = ReadonlyMap<Locale, ReadonlyMap<string, Record<string, unknown>>>;

/** Prefix of the admin panel namespaces, which exist only in Spanish. */
const ES_ONLY_PREFIX = 'admin-';

/**
 * Whether a namespace belongs to the admin panel and therefore needs only `es`.
 *
 * @param namespace - The namespace (locale file name without `.json`)
 */
export function isEsOnlyNamespace(namespace: string): boolean {
    return namespace.startsWith(ES_ONLY_PREFIX);
}

/**
 * Namespaces introduced (or extended) by SPEC-096 that MUST exist in all locales.
 * Keep in sync with the spec when adding new web-only namespaces.
 */
const SPEC_096_REQUIRED_NAMESPACES = [
    'nav',
    'footer',
    'common',
    'search',
    'contact',
    'ui',
    'account',
    // Venue listing namespaces (SPEC-239)
    'venue',
    // Listing shared — lead form, change-password, visibility (SPEC-239)
    'listing',
    // Legal cookies page + partners directory — registered as runtime
    // namespaces in HOS-163; enforce cross-locale parity so en/pt never drift.
    'cookies',
    'partners'
] as const;

const STRICT_EXTRA = process.env.I18N_CHECK_STRICT_EXTRA === '1';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** What {@link checkLocales} found. */
export interface CheckResult {
    readonly forbiddenNamespaces: ReadonlyArray<{ locale: Locale; namespace: string }>;
    readonly missingNamespaces: ReadonlyArray<{ locale: Locale; namespace: string }>;
    readonly missingKeys: ReadonlyArray<{ locale: Locale; namespace: string; key: string }>;
    readonly extraKeys: ReadonlyArray<{ locale: Locale; namespace: string; key: string }>;
    readonly missingRequiredNamespaces: ReadonlyArray<{ locale: Locale; namespace: string }>;
    readonly markedValues: ReadonlyArray<{
        locale: Locale;
        namespace: string;
        key: string;
        value: string;
    }>;
}

/**
 * A development marker at the START of a value: `[EN] `, `[PT] `, `[TODO]`, …
 *
 * Locale values are versioned content, so a marker written into a JSON file is
 * shipped to users verbatim — it is not a runtime fallback that something else
 * later replaces. H-57: 3.272 such values reached production, the most visible
 * being `[EN] La capacidad no puede ser menor a 1` in the accommodation editor.
 *
 * `en`/`pt` falling back to the `es` copy until translated is the documented
 * policy (apps/web/CLAUDE.md); tagging that fallback with a marker is not.
 */
const PLACEHOLDER_MARKER_RE = /^\s*\[[A-Z][A-Z0-9_]*\]/;

/**
 * Recursively collect the string leaves whose value opens with a marker.
 */
function extractMarkedValues(
    obj: Record<string, unknown>,
    prefix = ''
): Array<{ key: string; value: string }> {
    const marked: Array<{ key: string; value: string }> = [];
    for (const key in obj) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        const value = obj[key];
        if (typeof value === 'string') {
            if (PLACEHOLDER_MARKER_RE.test(value)) marked.push({ key: fullKey, value });
        } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            marked.push(...extractMarkedValues(value as Record<string, unknown>, fullKey));
        }
    }
    return marked;
}

/**
 * Recursively extract dot-notation keys from a JSON object.
 */
function extractKeys(obj: Record<string, unknown>, prefix = ''): string[] {
    const keys: string[] = [];
    for (const key in obj) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        const value = obj[key];
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            keys.push(...extractKeys(value as Record<string, unknown>, fullKey));
        } else {
            keys.push(fullKey);
        }
    }
    return keys;
}

/**
 * Read all JSON namespaces in a locale directory.
 */
function readLocaleNamespaces(locale: Locale): Map<string, Record<string, unknown>> {
    const dir = join(LOCALES_DIR, locale);
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    const namespaces = new Map<string, Record<string, unknown>>();

    for (const file of files) {
        const filePath = join(dir, file);
        if (!statSync(filePath).isFile()) continue;
        const namespace = file.replace(/\.json$/, '');
        const content = readFileSync(filePath, 'utf-8');
        try {
            namespaces.set(namespace, JSON.parse(content) as Record<string, unknown>);
        } catch (error) {
            console.error(`❌ Failed to parse ${filePath}:`, error);
            process.exit(1);
        }
    }

    return namespaces;
}

// ---------------------------------------------------------------------------
// Main check
// ---------------------------------------------------------------------------

/** Reads every locale from disk. */
function readLocales(): LocaleTree {
    return new Map(REQUIRED_LOCALES.map((locale) => [locale, readLocaleNamespaces(locale)]));
}

/**
 * Checks the parity of a set of locales.
 *
 * @param args.locales - The parsed namespaces of every locale
 * @returns Every finding, grouped by kind
 */
export function checkLocales({ locales }: { readonly locales: LocaleTree }): CheckResult {
    const reference = locales.get(REFERENCE_LOCALE);
    if (!reference) {
        throw new Error(`Reference locale '${REFERENCE_LOCALE}' not found`);
    }

    // Build the union of all namespaces present anywhere.
    const allNamespaces = new Set<string>();
    for (const ns of reference.keys()) allNamespaces.add(ns);
    for (const locale of REQUIRED_LOCALES) {
        const map = locales.get(locale);
        if (!map) continue;
        for (const ns of map.keys()) allNamespaces.add(ns);
    }

    const forbiddenNamespaces: Array<{ locale: Locale; namespace: string }> = [];
    const missingNamespaces: Array<{ locale: Locale; namespace: string }> = [];
    const missingKeys: Array<{ locale: Locale; namespace: string; key: string }> = [];
    const extraKeys: Array<{ locale: Locale; namespace: string; key: string }> = [];
    const missingRequiredNamespaces: Array<{ locale: Locale; namespace: string }> = [];
    const markedValues: Array<{
        locale: Locale;
        namespace: string;
        key: string;
        value: string;
    }> = [];

    // 1) Required SPEC-096 namespaces present in every locale.
    for (const requiredNs of SPEC_096_REQUIRED_NAMESPACES) {
        for (const locale of REQUIRED_LOCALES) {
            const map = locales.get(locale);
            if (!map?.has(requiredNs)) {
                missingRequiredNamespaces.push({ locale, namespace: requiredNs });
            }
        }
    }

    // 2) Per-namespace parity vs the reference locale.
    for (const namespace of allNamespaces) {
        if (isEsOnlyNamespace(namespace)) {
            for (const locale of ['en', 'pt'] as const) {
                if (locales.get(locale)?.has(namespace))
                    forbiddenNamespaces.push({ locale, namespace });
            }
        }
        const refContent = reference.get(namespace);
        const refKeys = refContent ? new Set(extractKeys(refContent)) : new Set<string>();

        const checkedLocales = isEsOnlyNamespace(namespace)
            ? ([REFERENCE_LOCALE] as const)
            : REQUIRED_LOCALES;

        for (const locale of checkedLocales) {
            const map = locales.get(locale);
            const localeContent = map?.get(namespace);
            if (!localeContent) {
                missingNamespaces.push({ locale, namespace });
                continue;
            }
            const localeKeys = new Set(extractKeys(localeContent));

            // 3) No value may open with a development marker, in any locale.
            for (const { key, value } of extractMarkedValues(localeContent)) {
                markedValues.push({ locale, namespace, key, value });
            }

            // Keys missing in the locale (relative to reference).
            for (const refKey of refKeys) {
                if (!localeKeys.has(refKey)) {
                    missingKeys.push({ locale, namespace, key: refKey });
                }
            }

            // Keys present in locale but not in reference (extra).
            if (locale !== REFERENCE_LOCALE) {
                for (const localeKey of localeKeys) {
                    if (!refKeys.has(localeKey)) {
                        extraKeys.push({ locale, namespace, key: localeKey });
                    }
                }
            }
        }
    }

    return {
        forbiddenNamespaces,
        missingNamespaces,
        missingKeys,
        extraKeys,
        missingRequiredNamespaces,
        markedValues
    };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

/**
 * Prints the findings.
 *
 * @param result - What {@link checkLocales} found
 * @returns Whether the check failed
 */
export function report(result: CheckResult): boolean {
    const {
        forbiddenNamespaces,
        missingNamespaces,
        missingKeys,
        extraKeys,
        missingRequiredNamespaces,
        markedValues
    } = result;

    let hasError = false;

    for (const { locale, namespace } of forbiddenNamespaces) {
        hasError = true;
        console.error(`Admin namespaces are Spanish only: remove ${locale}/${namespace}.json`);
    }

    if (markedValues.length > 0) {
        hasError = true;
        console.error(
            `\n❌ ${markedValues.length} value(s) start with a development marker and would be shown to users:`
        );
        for (const { locale, namespace, key, value } of markedValues.slice(0, 20)) {
            console.error(`   - [${locale}] ${namespace}.${key} = ${JSON.stringify(value)}`);
        }
        if (markedValues.length > 20) {
            console.error(`   ... (${markedValues.length - 20} more)`);
        }
        console.error('   Fall back to the Spanish copy WITHOUT the marker.');
    }

    if (missingRequiredNamespaces.length > 0) {
        hasError = true;
        console.error('\n❌ Missing SPEC-096 required namespaces:');
        for (const { locale, namespace } of missingRequiredNamespaces) {
            console.error(`   - [${locale}] ${namespace}.json`);
        }
    }

    if (missingNamespaces.length > 0) {
        hasError = true;
        console.error('\n❌ Missing namespaces (present in another locale but not in this one):');
        for (const { locale, namespace } of missingNamespaces) {
            console.error(`   - [${locale}] ${namespace}.json`);
        }
    }

    if (missingKeys.length > 0) {
        hasError = true;
        // Group output by locale + namespace for readability.
        const grouped = new Map<string, string[]>();
        for (const { locale, namespace, key } of missingKeys) {
            const bucket = `[${locale}] ${namespace}`;
            const arr = grouped.get(bucket) ?? [];
            arr.push(key);
            grouped.set(bucket, arr);
        }
        console.error('\n❌ Missing keys (present in `es` but not in this locale):');
        for (const [bucket, keys] of grouped) {
            console.error(`   ${bucket}: ${keys.length} key(s)`);
            for (const key of keys.slice(0, 10)) {
                console.error(`     • ${key}`);
            }
            if (keys.length > 10) {
                console.error(`     ... (${keys.length - 10} more)`);
            }
        }
    }

    if (extraKeys.length > 0) {
        const label = STRICT_EXTRA ? '❌ Extra keys' : '⚠️  Extra keys (warning)';
        console.error(`\n${label} (present in non-es locale but not in es):`);
        const grouped = new Map<string, string[]>();
        for (const { locale, namespace, key } of extraKeys) {
            const bucket = `[${locale}] ${namespace}`;
            const arr = grouped.get(bucket) ?? [];
            arr.push(key);
            grouped.set(bucket, arr);
        }
        for (const [bucket, keys] of grouped) {
            console.error(`   ${bucket}: ${keys.length} key(s)`);
            for (const key of keys.slice(0, 10)) {
                console.error(`     • ${key}`);
            }
            if (keys.length > 10) {
                console.error(`     ... (${keys.length - 10} more)`);
            }
        }
        if (STRICT_EXTRA) hasError = true;
    }

    if (!hasError) {
        console.log('✅ i18n parity OK (es/en/pt, admin-* only in es)');
    }

    return hasError;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(report(checkLocales({ locales: readLocales() })) ? 1 : 0);
}
