/**
 * HOS-4023 (HOS-55, AC-3.4) — every read of accommodation photos says whose photos it wants.
 *
 * `accommodation_media` holds the photos of the listing and the ones of its unit groups. A read
 * that forgets the difference puts the photos of one cabin in the gallery of the complex.
 *
 * What it does: reads the production sources of `apps/*\/src` and `packages/*\/src` with the
 * TypeScript AST and fails when, outside the model and the schema files:
 * - (raw) the table is read directly: `.from(accommodationMedia)`, a `join`, `alias(...)`,
 *   `db.query.accommodationMedia`, `with: { media }` on `db.query.accommodations`, SQL that says
 *   `from`/`join accommodation_media`, or the bare literal `'accommodation_media'`, which only
 *   serves to build SQL;
 * - (owner) `findByAccommodation`, `findByAccommodations` or `findFeatured` of the model is called
 *   without `owner` written in the call. A spread does not count;
 * - (inherited) a read inherited from `BaseModelImpl` that takes a filter is called on the model
 *   without `unitGroupId` written in the filter;
 * - (port) the model is handed to a helper by an object with `ownerKey: 'accommodationId'` and
 *   no `galleryScope` that names `unitGroupId`.
 *
 * Other models have methods of the same name, so the receiver is resolved inside its file: a
 * `new`, an import (aliased or not), a variable, a parameter, a class member, and the types that
 * file declares. A receiver called like the model counts as the model.
 *
 * The exceptions are a closed list with a reason and an exact count. One that no longer matches
 * what its file does fails too.
 *
 * What it does NOT see:
 * - SQL whose table name is built in variables, `.sql` files, and `raw(query)`;
 * - a receiver whose type is declared in another file, unless its name says it is the model or
 *   it calls `findByAccommodations`, which no other model has;
 * - a method taken out of the model (`const { findAll } = model`) or called by a computed name;
 * - `findById` and `findByIds`: whoever holds an id already chose the photo;
 * - `findWithRelations(..., { media: true })` of `AccommodationModel`;
 * - whether the `owner` written is the right one, nor writes (`update`, `delete`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createModelResolver, unwrap } from './lib/accommodation-media-receiver';

const SOURCE_FILE = /^(?:apps|packages)\/[^/]+\/src\/.+\.tsx?$/;
const TEST_FILE = /(?:\.(?:test|spec)\.tsx?$)|(?:^|\/)(?:test|tests|__tests__)\//;
const MODEL_FILE = 'packages/db/src/models/accommodation/accommodationMedia.model.ts';
const SCHEMA_DIR = 'packages/db/src/schemas/';
const HINT =
    /accommodation_?media|findByAccommodation|findFeatured|MediaModel|query\s*\.accommodations/i;

const OWNER_METHODS: ReadonlySet<string> = new Set([
    'findByAccommodation',
    'findByAccommodations',
    'findFeatured'
]);
const INHERITED_READS: ReadonlySet<string> = new Set([
    'findAll',
    'findOne',
    'count',
    'findWithRelations',
    'findOneWithRelations',
    'findAllWithRelations'
]);
const FROM_OR_JOIN = /^(?:from|(?:left|right|inner|full|cross)Join(?:Lateral)?|alias)$/;
const SQL_READ = /\b(?:from|join)\s+(?:only\s+)?(?:"?public"?\.)?"?accommodation_media\b/i;

/** A direct read of the table that is right as it is. */
export type RawReadException = {
    readonly file: string;
    /** How many direct reads the file has. One more or one less fails. */
    readonly reads: number;
    readonly why: string;
};

/** The closed list of direct reads. */
export const RAW_READ_EXCEPTIONS: readonly RawReadException[] = [
    {
        file: 'packages/service-core/src/services/newsletter/dynamic/accommodation-card.loader.ts',
        reads: 1,
        why: 'Filters by is_featured, and a CHECK keeps a group photo from being the cover.'
    },
    {
        file: 'packages/db/src/models/listing/listing-purge.model.ts',
        reads: 1,
        why: 'The purge covers every photo of the listing, whoever it belongs to.'
    },
    {
        file: 'packages/db/src/models/listing/listing-photo-moderation.model.ts',
        reads: 1,
        why: 'The approval queue covers every photo that waits, the ones of a unit group included.'
    },
    {
        file: 'packages/service-core/src/services/accommodation-conversion/apply-conversion.service.ts',
        reads: 1,
        why: 'Only locks the photos a conversion distributes, whoever they belong to.'
    },
    {
        file: 'packages/service-core/src/services/accommodation-conversion/conversion-table-map.ts',
        reads: 1,
        why: 'Reads nothing: a map with the name of every table tied to a listing.'
    }
];

/** One forbidden read. */
export type OwnerFinding = {
    readonly file: string;
    readonly line: number;
    readonly rule: 'raw' | 'owner' | 'inherited' | 'port';
    readonly what: string;
};

function hasKey(node: ts.Expression | undefined, key: string): boolean {
    if (!node) return false;
    const target = unwrap(node);
    if (!ts.isObjectLiteralExpression(target)) return false;
    return target.properties.some((prop) => keyOf(prop) === key);
}

function keyOf(prop: ts.ObjectLiteralElementLike): string | null {
    if (!prop.name) return null;
    return ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
}

function propertyValue(
    literal: ts.ObjectLiteralExpression,
    key: string
): ts.Expression | undefined {
    for (const prop of literal.properties) {
        if (keyOf(prop) !== key) continue;
        if (ts.isPropertyAssignment(prop)) return prop.initializer;
        if (ts.isShorthandPropertyAssignment(prop)) return prop.name;
    }
    return undefined;
}

/** The name after `<db>.query`, as in `db.query.accommodationMedia` or `db.query['x']`. */
function queryTable(node: ts.Node): string | null {
    const member = memberOf(node);
    return member && memberOf(unwrap(member.object))?.name === 'query' ? member.name : null;
}

function memberOf(node: ts.Node): { readonly object: ts.Expression; readonly name: string } | null {
    if (ts.isPropertyAccessExpression(node))
        return { object: node.expression, name: node.name.text };
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        return { object: node.expression, name: node.argumentExpression.text };
    }
    return null;
}

/**
 * Finds the forbidden reads of one file.
 *
 * @param args.file - Repository-relative path
 * @param args.source - The file's text
 * @returns The findings, and how many calls on the model the walk recognised
 */
export function findOwnerlessReads(args: { readonly file: string; readonly source: string }): {
    readonly findings: readonly OwnerFinding[];
    readonly modelCalls: number;
} {
    const { file, source } = args;
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const resolver = createModelResolver({ sourceFile });
    const findings: OwnerFinding[] = [];
    let modelCalls = 0;

    function add(node: ts.Node, rule: OwnerFinding['rule'], what: string): void {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        findings.push({ file, line: line + 1, rule, what });
    }

    function visitCall(call: ts.CallExpression): void {
        const callee = unwrap(call.expression);
        const member = memberOf(callee);
        const name = member?.name ?? (ts.isIdentifier(callee) ? callee.text : null);
        if (name === null) return;
        const [first] = call.arguments;
        if (FROM_OR_JOIN.test(name) && first && resolver.isTable(first)) {
            add(call, 'raw', `reads the table with ${name}(accommodationMedia)`);
        }
        if (!member) return;
        if (
            queryTable(unwrap(member.object)) === 'accommodations' &&
            first &&
            ts.isObjectLiteralExpression(unwrap(first))
        ) {
            const relations = propertyValue(unwrap(first) as ts.ObjectLiteralExpression, 'with');
            if (hasKey(relations, 'media')) {
                add(call, 'raw', 'loads every photo with `with: { media }`');
            }
        }
        const reads = OWNER_METHODS.has(name) || INHERITED_READS.has(name);
        if (!reads || !resolver.isModel({ node: member.object, method: name })) return;
        modelCalls += 1;
        if (OWNER_METHODS.has(name) && !hasKey(first, 'owner')) {
            add(call, 'owner', `calls ${name} without writing \`owner\` in the call`);
        }
        if (INHERITED_READS.has(name) && !hasKey(first, 'unitGroupId')) {
            add(call, 'inherited', `calls ${name} without \`unitGroupId\` in the filter`);
        }
    }

    function visitObject(literal: ts.ObjectLiteralExpression): void {
        const ownerKey = propertyValue(literal, 'ownerKey');
        const model = propertyValue(literal, 'mediaModel');
        if (!ownerKey || !model) return;
        const key = unwrap(ownerKey);
        if (!ts.isStringLiteralLike(key) || key.text !== 'accommodationId') return;
        if (!hasKey(propertyValue(literal, 'galleryScope'), 'unitGroupId')) {
            add(literal, 'port', 'hands the model over without `galleryScope: { unitGroupId }`');
        }
    }

    function visitText(node: ts.Node, text: string): void {
        if (text === 'accommodation_media' || SQL_READ.test(text)) {
            add(node, 'raw', 'names the table accommodation_media to read it with SQL');
        }
    }

    function visitTemplate(template: ts.TemplateExpression): void {
        // Rebuilt with the table in its place, so sql`... FROM ${accommodationMedia}` is seen.
        const text = template.templateSpans.reduce(
            (all, span) =>
                `${all}${resolver.isTable(span.expression) ? 'accommodation_media' : '?'}${span.literal.text}`,
            template.head.text
        );
        visitText(template, text);
    }

    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) visitCall(node);
        else if (ts.isObjectLiteralExpression(node)) visitObject(node);
        else if (ts.isStringLiteralLike(node)) visitText(node, node.text);
        else if (ts.isTemplateExpression(node)) visitTemplate(node);
        else if (queryTable(node) === 'accommodationMedia') {
            add(node, 'raw', 'reads the table with query.accommodationMedia');
        }
        ts.forEachChild(node, visit);
    }
    visit(sourceFile);
    return { findings, modelCalls };
}

function listSources(root: string): readonly string[] {
    const output = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return output
        .split('\0')
        .filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
        .filter((file) => file !== MODEL_FILE && !file.startsWith(SCHEMA_DIR))
        .filter((file) => existsSync(join(root, file)));
}

const HOW_TO_FIX =
    "Write `owner: 'listing'` (the general gallery), `{ unitGroupId }` or `'all'` in the call.";

/**
 * Runs the guard over a repository tree.
 *
 * @param args.root - Repository root (defaults to this repository)
 * @param args.exceptions - The closed list of direct reads (defaults to {@link RAW_READ_EXCEPTIONS})
 * @returns The exit code and the text to print
 */
export function run(
    args: { readonly root?: string; readonly exceptions?: readonly RawReadException[] } = {}
): { readonly exitCode: number; readonly output: string } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const exceptions = args.exceptions ?? RAW_READ_EXCEPTIONS;
    const failures: string[] = [];
    const rawReads = new Map<string, OwnerFinding[]>();
    let modelCalls = 0;
    const files = listSources(root);
    for (const file of files) {
        const source = readFileSync(join(root, file), 'utf8');
        if (!HINT.test(source)) continue;
        const result = findOwnerlessReads({ file, source });
        modelCalls += result.modelCalls;
        for (const finding of result.findings) {
            if (finding.rule === 'raw' && exceptions.some((row) => row.file === file)) {
                rawReads.set(file, [...(rawReads.get(file) ?? []), finding]);
                continue;
            }
            failures.push(`FAIL (${finding.rule}) ${file}:${finding.line} ${finding.what}`);
        }
    }
    if (modelCalls === 0) {
        failures.push(
            `FAIL (scan) no call on AccommodationMediaModel found in ${files.length} files: the walk looked at the wrong tree`
        );
    }
    for (const { file, reads } of exceptions) {
        const found = rawReads.get(file) ?? [];
        if (found.length === reads) continue;
        const lines = found.map(({ line }) => line).join(', ') || 'none';
        failures.push(
            `FAIL (exception) ${file} is listed with ${reads} direct read(s) and has ${found.length} (lines: ${lines}): fix the read or the list`
        );
    }
    if (failures.length > 0) {
        return { exitCode: 1, output: [...failures, HOW_TO_FIX].join('\n') };
    }
    return {
        exitCode: 0,
        output: `OK accommodation-media-owner: ${files.length} files, ${modelCalls} reads of the model say whose photos they want, ${exceptions.length} direct reads listed`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const result = run();
    (result.exitCode === 0 ? console.log : console.error)(result.output);
    process.exit(result.exitCode);
}
