/**
 * HOS-2925 AC-19 - static guard: `list_promotions` has no logic per vertical.
 *
 * Everything that differs between verticals comes from `OWNER_PROMOTION_SCOPES`
 * (`@repo/schemas`). This guard fails when a file of the tool folder names a
 * vertical or an entity type: an enum member (`.ACCOMMODATION`, `.VENUE`,
 * `.EXPERIENCE`), a quoted literal of one of them, or a branch that compares
 * `vertical` / `entityType` with a literal or an enum member. The only allowed
 * read is `OWNER_PROMOTION_SCOPES[...]`.
 *
 * What it does NOT see (read before trusting a green):
 * - an alias (`const v = VerticalEnum; v.VENUE` is caught by the member rule only
 *   because of `.VENUE`; `const { VENUE } = VerticalEnum` is not);
 * - a string built at runtime (`'ven' + 'ue'`, a template with a variable);
 * - a vertical named in a COMMENT (comments are stripped on purpose);
 * - logic that decides per vertical without naming one (a lookup in a local
 *   table keyed by a value read from the registry);
 * - files outside `apps/api/src/mcp/tools/promotion/`: the shared helpers the
 *   tool calls (`readOwnListingRow`, `readMyListings`) dispatch per vertical by
 *   design and are out of scope here.
 *
 * @module test/mcp/tools/promotion/list-promotions.vertical-agnostic.guard
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const TOOL_DIR = resolve(__dirname, '../../../../src/mcp/tools/promotion');

/** Removes block and line comments so prose cannot trip (or hide) a rule. */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const RULES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
    {
        name: 'a vertical or entity type enum member',
        pattern: /\.(ACCOMMODATION|VENUE|EXPERIENCE)\b/
    },
    {
        name: 'a quoted vertical literal',
        pattern: /(['"`])(accommodation|venue|experience)\1/
    },
    {
        name: 'a switch on vertical or entityType',
        pattern: /switch\s*\([^)]*\b(vertical|entityType)\b/
    },
    {
        name: 'a comparison of vertical or entityType with a literal or an enum member',
        pattern: /\b(vertical|entityType)\b\s*[!=]==?\s*(['"`]|[A-Z][A-Za-z]*\.)/
    }
];

/** The rules a source breaks. */
function violations(source: string): string[] {
    const code = stripComments(source);
    return RULES.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
}

/** Every `.ts` file under a directory. */
function listSources(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        return statSync(path).isDirectory()
            ? listSources(path)
            : path.endsWith('.ts')
              ? [path]
              : [];
    });
}

describe('list_promotions is vertical-agnostic (AC-19)', () => {
    const files = listSources(TOOL_DIR);

    it('scans the tool files', () => {
        expect(files.map((f) => f.split('/').pop())).toEqual(
            expect.arrayContaining([
                'list-promotions.ts',
                'promotion-reader.ts',
                'promotion-status.ts'
            ])
        );
    });

    it('finds no vertical-specific logic in the tool folder', () => {
        const found = files.flatMap((path) =>
            violations(readFileSync(path, 'utf8')).map((rule) => `${path}: ${rule}`)
        );
        expect(found).toEqual([]);
    });

    describe('the rules themselves', () => {
        it.each([
            ['an enum member', 'const x = VerticalEnum.VENUE;'],
            ['an entity type member', 'if (a) return OwnerPromotionEntityTypeEnum.ACCOMMODATION;'],
            ['a single-quoted literal', "const x = 'venue';"],
            ['a double-quoted literal', 'const x = "experience";'],
            ['a switch on the vertical', 'switch (scope.vertical) { default: break; }'],
            ['a comparison with a literal', "if (vertical === 'x') {}"],
            ['a comparison with an enum member', 'if (entityType !== Foo.BAR) {}']
        ])('catches %s', (_label, source) => {
            expect(violations(source)).not.toEqual([]);
        });

        it.each([
            ['the registry read', 'const s = OWNER_PROMOTION_SCOPES[row.entityType];'],
            ['comparing two variables', 'scope.vertical === vertical'],
            [
                'a comment naming a vertical',
                "// the 'venue' case\n/* VerticalEnum.VENUE */ const a = 1;"
            ]
        ])('lets through %s', (_label, source) => {
            expect(violations(source)).toEqual([]);
        });
    });
});
