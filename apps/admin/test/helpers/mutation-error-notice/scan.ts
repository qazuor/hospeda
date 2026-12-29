/**
 * @file scan.ts
 * @description Finds, for every `useMutation` of the admin panel, whether it declares
 * `meta: { errorNotice: 'silent' }` and whether each screen that uses it shows its error
 * (HOS-3906). What counts as showing it is in `evidence.ts`.
 */

import ts from 'typescript';
import { createEvidence, property, receiverOf } from './evidence';
import {
    createModuleGraph,
    type FunctionNode,
    functionName,
    isFunctionNode,
    type NamedFunction,
    type SourceFiles,
    walk
} from './module-graph';

/** One place that uses an action. */
export interface MutationUse {
    /** `<file>#<hook>` that calls `useMutation`. */
    readonly action: string;
    /** `<file>:<line>` of the use. */
    readonly at: string;
    /** Whether the global notice is silenced for this use. */
    readonly silent: boolean;
    /** Whether the screen shows the error. */
    readonly shown: boolean;
}

/**
 * The edit form of every entity. The `use<Entity>Page` hooks hand it their save action
 * inside `entityData`, and it catches and shows the failure of the save.
 */
export const ENTITY_SAVE_SCREEN = 'components/entity-pages/EntityEditContent.tsx';

const PAGE_HOOK = /^use\w+Page$/;
const HOOK = /^use[A-Z]/;

type Declared = 'silent' | 'option' | 'none';

interface Action {
    readonly id: string;
    readonly declared: Declared;
}

const isSilentText = (node: ts.Node | undefined): boolean =>
    node !== undefined && ts.isStringLiteral(node) && node.text === 'silent';

/** What the options of a `useMutation` call declare. */
function declaredBy(call: ts.CallExpression): Declared {
    const notice = property(property(call.arguments[0], 'meta'), 'errorNotice');
    if (!notice) return 'none';
    return isSilentText(notice) ? 'silent' : 'option';
}

/** The hook or component a node belongs to: the closest function named like one. */
function ownerOf(
    node: ts.Node
): { readonly name: string; readonly node: FunctionNode } | undefined {
    for (let current = node.parent; current; current = current.parent) {
        if (!isFunctionNode(current)) continue;
        const name = functionName(current);
        if (name && (HOOK.test(name) || /^[A-Z]/.test(name))) return { name, node: current };
    }
    return undefined;
}

/**
 * Scans the panel.
 *
 * @param args.files - Source text by path relative to `apps/admin/src`
 * @returns Every use of every action
 */
export function scanMutationUses({ files }: { readonly files: SourceFiles }): MutationUse[] {
    const graph = createModuleGraph({ files });
    const evidence = createEvidence(graph);
    const uses: MutationUse[] = [];
    const known = new Map<FunctionNode, readonly Action[]>();

    /**
     * The actions a hook creates, or the ones of the hooks it wraps. When a wrapper shows the
     * error itself, its callers have nothing left to show.
     */
    const actionsOf = (hook: NamedFunction): readonly Action[] => {
        const cached = known.get(hook.node);
        if (cached) return cached;
        known.set(hook.node, []);
        const actions: Action[] = [];
        walk(hook.node, (node) => {
            if (!ts.isCallExpression(node) || ownerOf(node)?.node !== hook.node) return;
            if (graph.isUseMutation({ file: hook.file, expression: node.expression }))
                actions.push({ id: `${hook.file}#${hook.name}`, declared: declaredBy(node) });
            else if (!evidence.byResult(hook.file, hook.node, node))
                actions.push(...actionsAt(hook.file, node));
        });
        known.set(hook.node, actions);
        return actions;
    };

    /** The actions behind a call to a hook, with the option the call passes. */
    const actionsAt = (file: string, call: ts.CallExpression): readonly Action[] => {
        const hook = graph.resolve({ file, expression: call.expression });
        // The save of a page hook is judged inside the hook: see ENTITY_SAVE_SCREEN.
        if (!hook || !HOOK.test(hook.name) || PAGE_HOOK.test(hook.name)) return [];
        const passes = call.arguments.some((arg) => isSilentText(property(arg, 'errorNotice')));
        return actionsOf(hook).map((action) =>
            action.declared === 'option' && passes ? { ...action, declared: 'silent' } : action
        );
    };

    for (const file of graph.files) {
        const source = graph.sourceOf(file);
        const add = (node: ts.Node, actions: readonly Action[], shown: boolean): void => {
            const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
            for (const { id, declared } of actions)
                uses.push({
                    action: id,
                    at: `${file}:${line}`,
                    silent: declared === 'silent',
                    shown
                });
        };

        /** A hook is called. */
        const visitCall = (node: ts.CallExpression): void => {
            const owner = ownerOf(node);
            if (!owner) return;
            const isOwn = graph.isUseMutation({ file, expression: node.expression });
            const actions = isOwn
                ? [{ id: `${file}#${owner.name}`, declared: declaredBy(node) }]
                : actionsAt(file, node);
            if (actions.length === 0) return;
            const shown =
                (!isOwn && PAGE_HOOK.test(owner.name)) || evidence.byResult(file, owner.node, node);
            // A hook that only hands the action over is judged where it is used.
            if (shown || !HOOK.test(owner.name)) add(node, actions, shown);
        };

        /** The hook itself, not its result, is given to a component. */
        const visitReference = (node: ts.Identifier): void => {
            const isDefault = ts.isBindingElement(node.parent) && node.parent.initializer === node;
            // `MUTATIONS.useSave`: the hook is a member of the object that a factory returned.
            const { parent } = node;
            const value =
                ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node;
            const receiver = receiverOf(value);
            if (!isDefault && !receiver) return;
            const hook = graph.resolve({ file, expression: value });
            const actions = hook ? actionsOf(hook) : [];
            if (actions.length === 0) return;
            const owner = ownerOf(node);
            const local = ts.isBindingElement(node.parent) ? node.parent.name.getText() : '';
            const shown = receiver
                ? evidence.byReceiver(file, receiver, true, 1)
                : !!owner && evidence.byHookName(file, owner.node, local, 1);
            add(node, actions, shown);
        };

        walk(source, (node) => {
            if (ts.isCallExpression(node)) visitCall(node);
            else if (ts.isIdentifier(node) && HOOK.test(node.text)) visitReference(node);
        });
    }
    return uses;
}
