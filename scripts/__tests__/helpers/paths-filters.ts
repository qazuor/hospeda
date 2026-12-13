/**
 * @fileoverview Reads `scripts/ci/paths-filters.yml` and matches a path against it exactly
 * as the `changes` job of `ci.yml` does (HOS-2799 T-9.1, T-7.7).
 *
 * `dorny/paths-filter` v4 compiles each pattern with `picomatch(pattern, { dot: true },
 * true)` and, with `predicate-quantifier: some-with-excludes`, matches a file when one
 * plain pattern matches and no negated one does. This reimplements those ~10 lines with
 * the same picomatch, resolved through vitest (which depends on it), so no new dependency.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parse } from 'yaml';

/** Repository root, from `scripts/__tests__/helpers`. */
const repoRoot = path.resolve(import.meta.dirname, '../../..');

/** A compiled picomatch glob, with the state that says whether it was negated. */
export type Matcher = ((input: string) => boolean) & {
    readonly state: { readonly negated: boolean };
};

/** picomatch as vitest resolves it (vitest depends on it; the root package does not). */
export const picomatch = createRequire(
    createRequire(import.meta.url).resolve('vitest/package.json')
)('picomatch') as (
    glob: string,
    options: { readonly dot: boolean },
    returnState: boolean
) => Matcher;

/** Filter name to its flattened patterns (YAML anchors resolved, nested lists flattened). */
export type Filters = Readonly<Record<string, readonly string[]>>;

/** The filters file, relative to the repo root. */
export const FILTERS_FILE = 'scripts/ci/paths-filters.yml';

/**
 * Parses the filters file, or the given text.
 *
 * @param input.text - YAML text; defaults to the real file.
 * @returns Every filter with its patterns flattened.
 */
export function loadPathsFilters({ text }: { readonly text?: string } = {}): Filters {
    const source = text ?? readFileSync(path.join(repoRoot, FILTERS_FILE), 'utf8');
    return Object.fromEntries(
        Object.entries(parse(source) as Record<string, unknown>).map(([name, value]) => [
            name,
            [value].flat(Number.POSITIVE_INFINITY) as string[]
        ])
    );
}

/**
 * dorny's `some-with-excludes`: one plain pattern matches and no negated one does.
 *
 * @param input.patterns - The patterns of one filter.
 * @param input.file - A repo-relative path.
 * @returns Whether the filter turns on for that file.
 */
export function matches({
    patterns,
    file
}: {
    readonly patterns: readonly string[];
    readonly file: string;
}): boolean {
    const matchers = patterns.map((p) => picomatch(p, { dot: true }, true));
    const excluded = matchers.some((m) => m.state.negated && !m(file));
    return !excluded && matchers.some((m) => !m.state.negated && m(file));
}
