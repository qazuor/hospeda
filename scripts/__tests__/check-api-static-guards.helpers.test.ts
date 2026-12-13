/**
 * @fileoverview The inline detector cases of the vitest guards that
 * `scripts/check-api-static-guards.ts` replaced (HOS-2808 T-7.2), ported verbatim so no
 * case is lost with the deleted files (risk R-F7-1). Each block names the file it came
 * from.
 */
import { describe, expect, it } from 'vitest';
import {
    findUtcDateTruncOverCreatedAt,
    promotionViolations,
    UTC_MONTH_PATTERN
} from '../api-static-guards/rules-ai';
import { wrapsTheRead } from '../api-static-guards/rules-listing';
import {
    appliesOwnerGrantFilter,
    blankStringsAndComments,
    executableSource,
    usesStripHelper
} from '../api-static-guards/rules-listing-shape';
import { declaresKey, parseRouteDeclarations } from '../api-static-guards/rules-partners';
import {
    findConstructions,
    hasNestedAppImport,
    splitTopLevelArgs
} from '../api-static-guards/rules-wiring-scan';

describe('isverified-badge-gate (was routes/isverified-badge-gate.guard.test.ts)', () => {
    it('requires executable owner-grant filtering, not comments, strings or imports', () => {
        expect(
            appliesOwnerGrantFilter(
                executableSource('// projectPublicAccommodations({ listings })')
            )
        ).toBe(false);
        expect(
            appliesOwnerGrantFilter(
                executableSource("const text = 'projectPublicAccommodationPage({ listings })';")
            )
        ).toBe(false);
        expect(
            appliesOwnerGrantFilter(
                executableSource('await projectPublicAccommodations({ listings })')
            )
        ).toBe(true);
        expect(
            appliesOwnerGrantFilter(
                executableSource('await projectPublicAccommodationPage({ listings })')
            )
        ).toBe(true);
        expect(
            appliesOwnerGrantFilter(executableSource('filterPublicPaidFieldsForOwner(row, grants)'))
        ).toBe(false);
    });
});

describe('rich-description-strip (was routes/rich-description-strip.guard.test.ts)', () => {
    it('does not accept a mention of the helper in a comment or a string', () => {
        expect(
            usesStripHelper(blankStringsAndComments('// stripRichDescriptionFields(result.data)'))
        ).toBe(false);
        expect(
            usesStripHelper(
                blankStringsAndComments('/** drops it via stripRichDescriptionFields */')
            )
        ).toBe(false);
        expect(
            usesStripHelper(blankStringsAndComments("const msg = 'stripRichDescriptionFields';"))
        ).toBe(false);
        expect(usesStripHelper('return stripRichDescriptionFields(result.data);')).toBe(true);
        expect(usesStripHelper('items: rows.map(stripRichDescriptionFields),')).toBe(true);
    });

    it('blanks strings without swallowing the code after them', () => {
        const sample = [
            "const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth';",
            '    responseSchema: AccommodationProtectedSchema,',
            "const scope = 'calendar';"
        ].join('\n');
        const stripped = blankStringsAndComments(sample);
        expect(/responseSchema:\s*AccommodationProtectedSchema\b/.test(stripped)).toBe(true);
        expect(stripped).not.toContain('accounts.google.com');
    });
});

describe('listing-faq-visibility (was utils/listing-faq-visibility.guard.test.ts)', () => {
    it('rejects a helper that merely appears in the file', () => {
        const decoy =
            'const r = await svc.getBySlug(a, b);\nconst x = withPublicVisibleFaqs(other);';
        expect(wrapsTheRead(decoy)).toBe(false);
    });

    it('accepts a helper that wraps the read result', () => {
        expect(
            wrapsTheRead(
                'const result = await svc.getBySlug(a, b);\nreturn withPublicVisibleFaqs(result);'
            )
        ).toBe(true);
    });
});

describe('list-promotions-vertical-agnostic (was mcp/tools/promotion/list-promotions.vertical-agnostic.guard.test.ts)', () => {
    it.each([
        ['an enum member', 'const x = VerticalEnum.VENUE;'],
        ['an entity type member', 'if (a) return OwnerPromotionEntityTypeEnum.ACCOMMODATION;'],
        ['a single-quoted literal', "const x = 'venue';"],
        ['a double-quoted literal', 'const x = "experience";'],
        ['a switch on the vertical', 'switch (scope.vertical) { default: break; }'],
        ['a comparison with a literal', "if (vertical === 'x') {}"],
        ['a comparison with an enum member', 'if (entityType !== Foo.BAR) {}']
    ])('catches %s', (_label, source) => {
        expect(promotionViolations(source)).not.toEqual([]);
    });

    it.each([
        ['the registry read', 'const s = OWNER_PROMOTION_SCOPES[row.entityType];'],
        ['comparing two variables', 'scope.vertical === vertical'],
        [
            'a comment naming a vertical',
            "// the 'venue' case\n/* VerticalEnum.VENUE */ const a = 1;"
        ]
    ])('lets through %s', (_label, source) => {
        expect(promotionViolations(source)).toEqual([]);
    });
});

describe('ai-quota-month-argentina (was guards/ai-quota-month-argentina.guard.test.ts)', () => {
    it('the date_trunc detector flags UTC buckets and accepts Argentina ones', () => {
        expect(findUtcDateTruncOverCreatedAt("date_trunc('month', created_at)")).toHaveLength(1);
        expect(
            // biome-ignore lint/suspicious/noTemplateCurlyInString: the input is SQL template source text
            findUtcDateTruncOverCreatedAt("sql`date_trunc('day', ${aiUsage.createdAt})`")
        ).toHaveLength(1);
        expect(
            findUtcDateTruncOverCreatedAt(
                "date_trunc('day', created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')"
            )
        ).toHaveLength(0);
        expect(
            findUtcDateTruncOverCreatedAt(
                // biome-ignore lint/suspicious/noTemplateCurlyInString: the input is SQL template source text
                'date_trunc(${unit}, ${aiUsage.createdAt} AT TIME ZONE ${tz})'
            )
        ).toHaveLength(0);
    });

    it('the pattern catches the forms it exists to forbid', () => {
        expect(UTC_MONTH_PATTERN.test('const m = now.getUTCMonth() + 1;')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getUtcMonthRange({ year, month })')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('d.setUTCMonth(d.getUTCMonth() - 1)')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getQuotaMonthRange({ now })')).toBe(false);
    });
});

describe('host-trade-usage-endpoint-shape (was routes/host-trade/usage-endpoint-shape.guard.test.ts)', () => {
    it('reads a declared key, not a prose mention, inside a nested config', () => {
        const [route] = parseRouteDeclarations(
            'export const r = createProtectedRoute({\n    /** requiredPermissions: no */\n    options: { a: {} },\n    middlewares: [x]\n});'
        );
        expect(route?.factory).toBe('createProtectedRoute');
        expect(declaresKey({ config: route?.config ?? '', key: 'middlewares' })).toBe(true);
        expect(declaresKey({ config: route?.config ?? '', key: 'requiredPermissions' })).toBe(
            false
        );
    });
});

describe('lead-intake-wiring and app-import-timeout parsers', () => {
    it('splits a multi-line construction into its top-level arguments', () => {
        const [call] = findConstructions({
            source: 'new X({ a: f(1, 2) }, [b, c], d, port())',
            className: 'X'
        });
        expect(splitTopLevelArgs(call ?? '')).toEqual(['{ a: f(1, 2) }', '[b, c]', 'd', 'port()']);
    });

    it('exempts a top-level app import and flags an indented one', () => {
        expect(hasNestedAppImport("const app = await import('../src/app');")).toBe(false);
        expect(hasNestedAppImport("    const app = await import('../src/app.js');")).toBe(true);
    });
});
