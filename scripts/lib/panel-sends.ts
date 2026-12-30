/**
 * Every place where the admin panel sends a request (HOS-3966, HOS-4314): the one walk the
 * guards over the API calls share, whatever each of them reads in the call afterwards.
 */
import ts from 'typescript';
import {
    ADMIN_SRC,
    createCallFinder,
    createPanelProgram,
    type SourceText,
    useOf
} from './panel-program.js';
import { createStringReader } from './static-strings.js';

/** The functions that send a request. */
export type Sender = 'fetchApi' | 'adminFetch';

/** The file that defines each sender. What these files do inside is not a call of the panel. */
const SENDERS: Readonly<Record<Sender, string>> = {
    fetchApi: `${ADMIN_SRC}/lib/api/client.ts`,
    adminFetch: `${ADMIN_SRC}/lib/api/admin-fetch.ts`
};

/** One use of a sender. */
export interface PanelSend {
    readonly sender: Sender;
    /** The name of the sender, where it is used. */
    readonly name: ts.Identifier;
    /** The call, or null when the sender is handed over as a value. */
    readonly call: ts.CallExpression | null;
}

/** The file and line of a node, relative to the repository root. */
export function placeOf(node: ts.Node): { readonly file: string; readonly line: number } {
    const source = node.getSourceFile();
    return {
        file: source.fileName.slice(1),
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1
    };
}

/**
 * Finds every use of `fetchApi` and `adminFetch`, with the readers to look into them.
 *
 * @param input - `files`: the sources of the panel.
 */
export function findPanelSends({ files }: { readonly files: readonly SourceText[] }) {
    const program = createPanelProgram({ files });
    const reader = createStringReader({ checker: program.getTypeChecker() });
    const finder = createCallFinder({ program, files, symbolOf: reader.symbolOf });
    const homes = Object.values(SENDERS);
    const sends: PanelSend[] = [];
    for (const sender of Object.keys(SENDERS) as Sender[]) {
        const isHomeSymbol = (node: ts.Identifier) => {
            const declared = reader.symbolOf(node)?.valueDeclaration;
            return declared?.getSourceFile().fileName === `/${SENDERS[sender]}`;
        };
        // By name as well: a call must not escape because its import could not be followed.
        const same = (use: ts.Identifier) => use.text === sender || isHomeSymbol(use);
        for (const name of finder.usesOf({ name: sender, same })) {
            if (homes.includes(placeOf(name).file)) continue;
            const use = useOf(name);
            if (use === 'mention') continue;
            const call = use !== 'value' && ts.isCallExpression(use.node) ? use.node : null;
            sends.push({ sender, name, call });
        }
    }
    return { finder, reader, sends };
}
