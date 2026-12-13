/**
 * One snapshot for every enum the package exports (HOS-2799 F6, T-6.7).
 *
 * Replaces the per-enum files that re-listed literals one `toBe` at a time
 * (`should define X`, `should have exactly N values`, `should accept "x"`, ...).
 * Those failed on any change and said nothing else, so this file keeps the one
 * useful thing they did — a changed value fails — for the WHOLE barrel at once:
 *
 * - **Values.** Every plain-data export of `src/enums/index.ts` (enums and the
 *   constants derived from them) is snapshotted key by key, in declaration
 *   order. Adding, removing, renaming or reordering a member shows up as one
 *   reviewed diff in `__snapshots__/enums.snapshot.test.ts.snap`.
 * - **Schemas.** Every exported Zod schema must be a `ZodEnum` built over exactly
 *   one exported enum object. Each one accepts every member unchanged and rejects
 *   the generic bad inputs, and its error messages (unknown value, empty string,
 *   missing value) are snapshotted, so a changed i18n key is a reviewed diff too.
 *
 * Fail-closed:
 * - a floor on the number of enums found, so a broken barrel import or a filter
 *   that matches nothing cannot pass with an empty snapshot;
 * - a completeness check that every `export enum` declared under `src/enums/`
 *   reaches the snapshot through the barrel.
 *
 * Tests that assert behaviour beyond the literal values (absence locks such as
 * "never an UNKNOWN bucket", cross-enum relations, helpers, the permission
 * guards) stay in their own files. Never update this snapshot with `-u` without
 * reading the diff: a changed value is usually a persisted string in Postgres.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ZodEnum, ZodError } from 'zod';
import * as enumsBarrel from '../../src/enums/index.js';

/**
 * How many `*Enum` exports the barrel held when this file was written
 * (106 on `origin/staging` bc51875109). Only ever raise it.
 */
const ENUM_EXPORT_FLOOR = 106;

/** A value no enum in this package declares. */
const NOT_A_MEMBER = '__not_an_enum_member__';

const ENUMS_SOURCE_DIR = fileURLToPath(new URL('../../src/enums/', import.meta.url));

type EnumLikeData = Readonly<Record<string, unknown>> | readonly unknown[];

interface ExportClassification {
    readonly data: ReadonlyMap<string, EnumLikeData>;
    readonly schemas: ReadonlyMap<string, unknown>;
}

/**
 * Splits the barrel's exports into plain data (enums, derived constants) and
 * Zod schemas. Functions are behaviour and are tested in their own files.
 */
function classifyExports(input: {
    readonly exports: Readonly<Record<string, unknown>>;
}): ExportClassification {
    const data = new Map<string, EnumLikeData>();
    const schemas = new Map<string, unknown>();
    for (const [name, value] of Object.entries(input.exports)) {
        if (typeof value === 'function') continue;
        if (value !== null && typeof value === 'object' && '_zod' in value) {
            schemas.set(name, value);
            continue;
        }
        if (Array.isArray(value)) {
            data.set(name, value);
            continue;
        }
        if (value !== null && typeof value === 'object') {
            data.set(name, value as Readonly<Record<string, unknown>>);
            continue;
        }
        throw new Error(`Unexpected ${typeof value} export "${name}" in the enums barrel`);
    }
    return { data, schemas };
}

/**
 * Collects every `export enum <Name>` declared in `src/enums/*.ts`, so an enum
 * that never reaches the barrel (and therefore this snapshot) fails loudly.
 */
function declaredEnumNames(): readonly string[] {
    const names: string[] = [];
    for (const file of readdirSync(ENUMS_SOURCE_DIR)) {
        if (!file.endsWith('.ts')) continue;
        const source = readFileSync(`${ENUMS_SOURCE_DIR}${file}`, 'utf8');
        for (const match of source.matchAll(/^export enum (\w+)/gm)) {
            if (match[1]) names.push(match[1]);
        }
    }
    return names.sort();
}

/** Returns the first issue message a schema produces for `input`, if it rejects it. */
function firstIssueMessage(input: {
    readonly schema: ZodEnum;
    readonly value: unknown;
}): string | undefined {
    const result = input.schema.safeParse(input.value);
    return result.success ? undefined : result.error.issues[0]?.message;
}

/** Flips the case of a string member; returns undefined when flipping changes nothing. */
function caseVariant(value: string): string | undefined {
    const flipped = value === value.toUpperCase() ? value.toLowerCase() : value.toUpperCase();
    return flipped === value ? undefined : flipped;
}

const { data, schemas } = classifyExports({ exports: enumsBarrel });
const enumExportNames = [...data.keys()].filter((name) => name.endsWith('Enum'));

/**
 * Every exported schema paired with the enum object it was built over, found by
 * identity (`z.nativeEnum(X).enum === X`). Built once; the pairing test below
 * asserts every schema found exactly one partner.
 */
const schemaPairs = [...schemas.entries()].map(([schemaName, schema]) => {
    const enumName =
        schema instanceof ZodEnum
            ? [...data.entries()].find(([, value]) => value === schema.enum)?.[0]
            : undefined;
    return { schemaName, schema, enumName };
});

describe('enums barrel: completeness (fail closed)', () => {
    it('finds at least the frozen floor of *Enum exports', () => {
        expect(enumExportNames.length).toBeGreaterThanOrEqual(ENUM_EXPORT_FLOOR);
    });

    it('exports every `export enum` declared under src/enums', () => {
        const declared = declaredEnumNames();
        const missing = declared.filter((name) => !data.has(name));

        expect(declared.length).toBeGreaterThanOrEqual(ENUM_EXPORT_FLOOR);
        expect(missing).toEqual([]);
    });

    it('exports every *Enum name as plain data, never as a function or schema', () => {
        const misplaced = Object.keys(enumsBarrel).filter(
            (name) => name.endsWith('Enum') && !data.has(name)
        );

        expect(misplaced).toEqual([]);
    });

    it('builds every exported schema as a ZodEnum over exactly one exported enum', () => {
        const unpaired = schemaPairs
            .filter(({ enumName }) => enumName === undefined)
            .map(({ schemaName }) => schemaName);

        expect(schemaPairs.length).toBeGreaterThan(0);
        expect(unpaired).toEqual([]);
    });
});

describe('enums barrel: values snapshot', () => {
    it('matches the reviewed snapshot of every exported enum and derived constant', () => {
        const snapshot = Object.fromEntries(
            [...data.entries()].sort(([a], [b]) => a.localeCompare(b))
        );

        expect(Object.keys(snapshot).length).toBeGreaterThanOrEqual(ENUM_EXPORT_FLOOR);
        expect(snapshot).toMatchSnapshot();
    });

    it('matches the reviewed snapshot of every schema: its enum and its error messages', () => {
        const snapshot = Object.fromEntries(
            schemaPairs
                .filter(
                    (pair): pair is typeof pair & { schema: ZodEnum } =>
                        pair.schema instanceof ZodEnum
                )
                .sort((a, b) => a.schemaName.localeCompare(b.schemaName))
                .map(({ schemaName, schema, enumName }) => [
                    schemaName,
                    {
                        enum: enumName,
                        unknownMessage: firstIssueMessage({ schema, value: NOT_A_MEMBER }),
                        emptyMessage: firstIssueMessage({ schema, value: '' }),
                        missingMessage: firstIssueMessage({ schema, value: undefined })
                    }
                ])
        );

        expect(Object.keys(snapshot).length).toBe(schemaPairs.length);
        expect(snapshot).toMatchSnapshot();
    });
});

describe('enum schemas: generic contract', () => {
    const pairs = schemaPairs.flatMap(({ schemaName, schema, enumName }) => {
        const members = enumName === undefined ? undefined : data.get(enumName);
        return schema instanceof ZodEnum && members !== undefined && !Array.isArray(members)
            ? [{ schemaName, schema, values: Object.values(members) }]
            : [];
    });

    it('covers every paired schema', () => {
        expect(pairs.length).toBe(schemaPairs.length);
    });

    it.each(pairs)('$schemaName accepts every member and returns it unchanged', ({
        schema,
        values
    }) => {
        expect(values.length).toBeGreaterThan(0);
        for (const value of values) {
            expect(schema.parse(value)).toBe(value);
        }
    });

    it.each(
        pairs
    )('$schemaName rejects non-members, empty, missing, non-string and case variants with a ZodError', ({
        schema,
        values
    }) => {
        const members = new Set<unknown>(values);
        const caseVariants = values
            .filter((value): value is string => typeof value === 'string')
            .map(caseVariant)
            .filter((variant): variant is string => variant !== undefined)
            .filter((variant) => !members.has(variant));
        const rejected: readonly unknown[] = [
            NOT_A_MEMBER,
            '',
            null,
            undefined,
            0,
            {},
            [],
            ...caseVariants
        ];

        for (const value of rejected) {
            const result = schema.safeParse(value);
            expect(result.success, `${String(value)} should be rejected`).toBe(false);
            if (!result.success) {
                expect(result.error).toBeInstanceOf(ZodError);
            }
        }
    });
});
