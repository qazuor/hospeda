/**
 * Finds files that are almost the same (HOS-4312): the measure of `check-admin-duplicates.ts`,
 * whose header says what it sees and what it does not.
 */
import ts from 'typescript';

/** Two files are alike when at least this share of their lines is the same, in the same order. */
export const MIN_LIKENESS = 0.8;

/** Shorter files are not compared: a barrel or a two-line wrapper is alike to any other. */
export const MIN_LINES = 15;

/**
 * Entity words. A run of them inside an identifier becomes one mark, so `useEventTagList` and
 * `useAmenityList` read the same. Changing this list changes the measure: the origin and the
 * limit have to be measured again, together.
 */
const ENTITY_WORDS: ReadonlySet<string> = new Set(
    (
        'accommodation addon alliance amenity attraction author booking campaign catalog category ' +
        'client collection comment conversation destination discount event experience faq feature ' +
        'flag gallery host interest invoice lead listing location media menu moderation newsletter ' +
        'organizer owner package partner payment permission photo plan poi point post product promo ' +
        'promotion provider refund reply review role service setting sponsor sponsorship ' +
        'subscriber subscription tag template term trade trial user venue vertical'
    ).split(' ')
);

/** A file to measure. */
export interface MeasuredFile {
    readonly file: string;
    readonly source: string;
}

/** Files alike to each other, directly or through another of the group. */
export interface DuplicateGroup {
    /** Sorted by path. */
    readonly files: readonly string[];
    /** Lines of all of them but the longest. */
    readonly redundantLines: number;
}

/** The measure of a set of files. */
export interface DuplicateReport {
    /** From the most redundant lines to the fewest. */
    readonly groups: readonly DuplicateGroup[];
    readonly duplicatedFiles: number;
    readonly redundantLines: number;
}

/** Order by code unit: the same on every machine, unlike a locale order. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const singular = (word: string): string =>
    word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.replace(/s$/, '');

/** Replaces every run of entity words of an identifier with one mark, whatever its case. */
export function maskEntities(name: string): string {
    const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[^A-Za-z]+/g) ?? [name];
    const masked: string[] = [];
    for (const word of words) {
        const plain = word.toLowerCase();
        const isEntity = ENTITY_WORDS.has(plain) || ENTITY_WORDS.has(singular(plain));
        // Constants are written with `_` between the words of an entity.
        if (isEntity && masked.at(-1) === '_' && masked.at(-2) === '#') masked.pop();
        if (!isEntity) masked.push(plain);
        else if (masked.at(-1) !== '#') masked.push('#');
    }
    // `of` joins two entities only in `PointOfInterest`.
    return masked.join('').replaceAll('#of#', '#');
}

/**
 * The lines of a file without what a copy changes: no comments and no blank lines, one mark for
 * every text (strings, template pieces, JSX text) and one for every entity name.
 *
 * It reads the syntax tree, so a `//` inside a string is not a comment.
 */
export function normalizeLines({ file, source }: MeasuredFile): readonly string[] {
    const tree = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        false,
        file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX
    );
    const lines = new Map<number, string[]>();
    const add = (node: ts.Node, text: string) => {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
        const tokens = lines.get(line);
        if (tokens) tokens.push(text);
        else lines.set(line, [text]);
    };
    const visit = (node: ts.Node): void => {
        // JSDoc hangs from the tree as nodes of its own.
        if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode)
            return;
        if (ts.isJsxText(node)) {
            if (!node.containsOnlyTriviaWhiteSpaces) add(node, 'TEXT');
        } else if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
            add(node, 'TEXT');
        } else if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
            add(node, maskEntities(node.text));
        } else {
            const children = node.getChildren(tree);
            if (children.length > 0) for (const child of children) visit(child);
            else if (node.getWidth(tree) > 0) add(node, node.getText(tree));
        }
    };
    visit(tree);
    return [...lines.entries()].sort(([a], [b]) => a - b).map(([, tokens]) => tokens.join(' '));
}

/** A file ready to be compared. */
interface Candidate {
    readonly file: string;
    /** Each line as a number: equal lines have the same one. */
    readonly lines: Int32Array;
    /** The same numbers in order, to count the shared ones without looking at the order. */
    readonly sorted: Int32Array;
}

/** How many lines two files share, wherever they are: never less than {@link commonInOrder}. */
function commonAnywhere(a: Int32Array, b: Int32Array): number {
    let common = 0;
    for (let i = 0, j = 0; i < a.length && j < b.length; ) {
        const left = a[i] as number;
        const right = b[j] as number;
        if (left === right) {
            common += 1;
            i += 1;
            j += 1;
        } else if (left < right) i += 1;
        else j += 1;
    }
    return common;
}

/** Longest list of lines two files share in the same order. */
function commonInOrder(a: Int32Array, b: Int32Array): number {
    let previous = new Int32Array(b.length + 1);
    let current = new Int32Array(b.length + 1);
    for (const line of a) {
        for (let j = 1; j <= b.length; j++) {
            current[j] =
                line === b[j - 1]
                    ? (previous[j - 1] as number) + 1
                    : Math.max(previous[j] as number, current[j - 1] as number);
        }
        [previous, current] = [current, previous];
    }
    return previous[b.length] as number;
}

/** Whether two files are alike. The cheap counts go first: they discard almost every pair. */
function areAlike(a: Candidate, b: Candidate): boolean {
    const needed = (MIN_LIKENESS * (a.lines.length + b.lines.length)) / 2;
    return (
        Math.min(a.lines.length, b.lines.length) >= needed &&
        commonAnywhere(a.sorted, b.sorted) >= needed &&
        commonInOrder(a.lines, b.lines) >= needed
    );
}

/**
 * Groups the files that are alike and counts their redundant lines.
 *
 * The answer depends only on the paths and the text of the files, not on the order they come in.
 *
 * @param input.files - The files to compare
 * @returns The groups and their totals
 */
export function findNearDuplicates({
    files
}: {
    readonly files: readonly MeasuredFile[];
}): DuplicateReport {
    const numbers = new Map<string, number>();
    const numberOf = (line: string): number => {
        const known = numbers.get(line);
        if (known !== undefined) return known;
        numbers.set(line, numbers.size);
        return numbers.size - 1;
    };
    const candidates = files
        .map((file): Candidate => {
            const lines = Int32Array.from(normalizeLines(file), numberOf);
            return { file: file.file, lines, sorted: lines.slice().sort() };
        })
        .filter(({ lines }) => lines.length >= MIN_LINES)
        .sort((a, b) => a.lines.length - b.lines.length || compare(a.file, b.file));

    const parents = candidates.map((_, index) => index);
    const rootOf = (index: number): number => {
        let root = index;
        while (parents[root] !== root) root = parents[root] as number;
        parents[index] = root;
        return root;
    };
    candidates.forEach((a, i) => {
        for (let j = i + 1; j < candidates.length; j++) {
            const b = candidates[j] as Candidate;
            // Sorted by length: from here on every file is too long to be alike.
            if (a.lines.length < (MIN_LIKENESS * (a.lines.length + b.lines.length)) / 2) break;
            if (rootOf(i) !== rootOf(j) && areAlike(a, b)) parents[rootOf(j)] = rootOf(i);
        }
    });

    const members = new Map<number, Candidate[]>();
    candidates.forEach((candidate, index) => {
        const root = rootOf(index);
        members.set(root, [...(members.get(root) ?? []), candidate]);
    });
    const groups = [...members.values()]
        .filter((group) => group.length > 1)
        .map((group): DuplicateGroup => {
            const lengths = group.map(({ lines }) => lines.length);
            return {
                files: group.map(({ file }) => file).sort(compare),
                redundantLines:
                    lengths.reduce((sum, length) => sum + length, 0) - Math.max(...lengths)
            };
        })
        .sort(
            (a, b) =>
                b.redundantLines - a.redundantLines ||
                compare(a.files[0] as string, b.files[0] as string)
        );
    return {
        groups,
        duplicatedFiles: groups.reduce((sum, group) => sum + group.files.length, 0),
        redundantLines: groups.reduce((sum, group) => sum + group.redundantLines, 0)
    };
}
