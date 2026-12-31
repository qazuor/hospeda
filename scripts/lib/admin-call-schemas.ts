/**
 * Tells which requests of the admin panel leave without a `schema` to check the answer with
 * (HOS-4314).
 *
 * It only says yes when it can see the schema: written in the call, or followed through
 * constants, imports, ternaries and readable spreads up to something a package exports. When
 * `schema` is a parameter of a wrapper or a factory, each caller answers for itself, in its own
 * file. Whatever cannot be read counts as not checked.
 */
import ts from 'typescript';
import type { SourceText } from './panel-program.js';
import { findPanelSends, placeOf, type Sender } from './panel-sends.js';
import { NOTHING, type Origin } from './static-readings.js';
import { type Bindings, bindParameters, unwrap } from './static-ts.js';

/** A request whose answer nobody checks. */
export interface UncheckedCall {
    readonly file: string;
    readonly line: number;
    readonly sender: Sender;
    readonly problem: string;
}

/** What {@link readUncheckedCalls} found. */
export interface UncheckedCalls {
    /** How many places of the code use `fetchApi` or `adminFetch`. */
    readonly read: number;
    readonly unchecked: readonly UncheckedCall[];
}

/**
 * Reads every request of the panel and returns the ones without a readable `schema`.
 *
 * @param input - `files`: the sources of the panel.
 */
export function readUncheckedCalls({
    files
}: {
    readonly files: readonly SourceText[];
}): UncheckedCalls {
    const { finder, reader, sends } = findPanelSends({ files });
    const found = new Map<string, UncheckedCall>();

    /** Whether a value is certainly there: it comes from something a package exports. */
    function isSchema(node: ts.Node, bindings: Bindings, seen: ReadonlySet<ts.Node>): boolean {
        // For a spread nobody can read, the reader gives back the spread expression itself.
        if (seen.has(node) || ts.isSpreadAssignment(node.parent)) return false;
        let root = node;
        while (
            ts.isPropertyAccessExpression(root) ||
            ts.isElementAccessExpression(root) ||
            ts.isCallExpression(root)
        )
            root = unwrap(root.expression);
        if (!ts.isIdentifier(root)) return false;
        if (reader.isFromPackage(root)) return true;
        if (root === node) return false;
        // `Base.extend({ … })`: as good as `Base`.
        const visited = new Set([...seen, node]);
        const origins = reader.follow(root, bindings);
        return (
            origins.length > 0 &&
            origins.every(
                (origin) => origin.node !== null && isSchema(origin.node, origin.bindings, visited)
            )
        );
    }

    /** Why a request is not checked, and the parameters that could still bring the schema. */
    function problemOf({
        send,
        sender,
        bindings
    }: {
        readonly send: ts.CallExpression;
        readonly sender: Sender;
        readonly bindings: Bindings;
    }): { readonly text: string; readonly free: Origin['free'] } | 'checked' | 'not reached' {
        if (sender === 'adminFetch')
            return { text: 'adminFetch never checks the answer', free: NOTHING.free };
        const argument = send.arguments[0] && unwrap(send.arguments[0]);
        if (!argument || !ts.isObjectLiteralExpression(argument))
            return { text: 'the input is not written in the call', free: NOTHING.free };
        const start: Origin = { ...NOTHING, node: argument, bindings };
        const origins = reader.propertyOf(start, 'schema', argument, 0);
        if (!origins.length) return 'not reached';
        const bad = origins.filter(
            ({ node, bindings: known }) => node === null || !isSchema(node, known, new Set())
        );
        if (!bad.length) return 'checked';
        return {
            text: bad.some(({ node }) => node === null)
                ? 'it has no schema'
                : 'its schema cannot be read',
            // Without it in every way the code can run, no caller can add it.
            free: origins.every(({ node }) => node === null)
                ? NOTHING.free
                : new Set(bad.flatMap(({ free }) => [...free]))
        };
    }

    /** Judges a request, and asks each caller when the schema comes from a parameter. */
    function readSend({
        send,
        sender,
        bindings,
        site,
        visited
    }: {
        readonly send: ts.CallExpression;
        readonly sender: Sender;
        readonly bindings: Bindings;
        /** The request, or the last caller followed: where to report it. */
        readonly site: ts.Node;
        readonly visited: ReadonlySet<ts.Node>;
    }): void {
        const problem = problemOf({ send, sender, bindings });
        if (problem === 'checked') return;
        // With what this caller hands over, the code never gets to the request.
        if (problem === 'not reached' && site !== send) return;
        const free = problem === 'not reached' ? NOTHING.free : problem.free;
        const text = problem === 'not reached' ? 'its schema cannot be read' : problem.text;
        const fn = [...new Set([...free].map(({ parent }) => parent))].find(
            (candidate) => !visited.has(candidate) && finder.callersOf(candidate).calls.length > 0
        );
        const callers = fn ? finder.callersOf(fn) : null;
        if (fn && callers) {
            for (const { node, args } of callers.calls)
                readSend({
                    send,
                    sender,
                    bindings: bindParameters({ fn, args, bindings }),
                    site: node,
                    visited: new Set([...visited, fn])
                });
            if (!callers.open) return;
        }
        const key = [send, site].map((node) => `${placeOf(node).file}:${node.pos}`).join();
        found.set(key, { ...placeOf(site), sender, problem: text });
    }

    for (const { sender, name, call } of sends) {
        if (call)
            readSend({ send: call, sender, bindings: new Map(), site: call, visited: new Set() });
        else
            found.set(`${placeOf(name).file}:${name.pos}`, {
                ...placeOf(name),
                sender,
                problem: `${sender} is handed over as a value`
            });
    }
    return {
        read: sends.length,
        unchecked: [...found.values()].sort(
            (a, b) => a.file.localeCompare(b.file) || a.line - b.line
        )
    };
}
