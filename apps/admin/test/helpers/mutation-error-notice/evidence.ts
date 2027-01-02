/**
 * @file evidence.ts
 * @description Decides whether a screen shows the error of an action (HOS-3906).
 *
 * It does when it:
 * - reads `.error` or `.isError` of the action;
 * - raises an error toast, or fills an error state (`setError(...)`), from the `catch`
 *   around `mutateAsync`, from a `.catch(...)` or from an `onError`;
 * - passes the action, its hook or the function that runs it to a component that does one
 *   of those;
 * - spreads what its hook returned (`<Queue {...decisions} />`) into a component that shows
 *   the text of a `failed` notice, as `ModerationQueue` does.
 * - supplies the action as `useAppForm`'s `onSave` and renders that form's `SubmitNotice`.
 *
 * Blind spots: an action inside an object that is not an adapted action, a failure followed
 * through more than three functions or components, and an error state whose setter name does
 * not say so. A `silent` action used that way is reported, never assumed right.
 */

import ts from 'typescript';
import {
    type FunctionNode,
    functionName,
    isFunctionNode,
    type ModuleGraph,
    unwrap,
    walk
} from './module-graph';

const TOAST = /^(addToast|toast|showToast)$/;
const ERROR_TOAST = /^(toastError|showErrorToast|showError|notifyError)$/;
const ERROR_STATE = /^set\w*(Error|Failed|Failure|Notice|Message|Rejection)\w*$/;
const EMPTY = /^(null|undefined|false|''|""|\{\})$/;
/** How many functions or components a failure is followed through. */
const MAX_DEPTH = 3;

/** A component and the prop it receives. */
export interface Receiver {
    readonly component: ts.Expression;
    readonly prop: string;
}

/** The value of `name` in an object literal. */
export function property(object: ts.Node | undefined, name: string): ts.Node | undefined {
    if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
    for (const entry of object.properties) {
        if (entry.name?.getText() !== name) continue;
        if (ts.isPropertyAssignment(entry)) return unwrap(entry.initializer);
        if (ts.isShorthandPropertyAssignment(entry)) return entry.name;
        if (ts.isMethodDeclaration(entry)) return entry;
    }
    return undefined;
}

/** The node with the casts and parentheses around it. */
function outermost(node: ts.Node): ts.Node {
    let current = node;
    while (
        ts.isAsExpression(current.parent) ||
        ts.isParenthesizedExpression(current.parent) ||
        ts.isNonNullExpression(current.parent)
    )
        current = current.parent;
    return current;
}

/** The component and prop that receive a value, in JSX or in `createElement`. */
export function receiverOf(value: ts.Node): Receiver | undefined {
    const { parent } = outermost(value);
    if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) {
        const component = parent.parent.parent.parent.tagName;
        return ts.isIdentifier(component)
            ? { component, prop: parent.parent.name.getText() }
            : undefined;
    }
    const isEntry = ts.isPropertyAssignment(parent) && parent.name !== value;
    if (!isEntry && !ts.isShorthandPropertyAssignment(parent)) return undefined;
    const call = parent.parent.parent;
    if (
        !ts.isCallExpression(call) ||
        !call.expression.getText().endsWith('createElement') ||
        call.arguments[1] !== parent.parent
    )
        return undefined;
    const [first] = call.arguments;
    // `createElement(Cell<Row>, {...})` carries type arguments.
    const component = first && ts.isExpressionWithTypeArguments(first) ? first.expression : first;
    return component ? { component, prop: parent.name.getText() } : undefined;
}

/** A toast variant that is, or can be, an error: `'error'` or a computed one. */
function isErrorVariant(variant: ts.Node | undefined): boolean {
    if (!variant) return false;
    if (ts.isStringLiteral(variant)) return /^(error|destructive)$/.test(variant.text);
    return true;
}

/** Whether `node` raises an error toast by itself, without counting error states. */
export function raisesErrorToast(node: ts.Node): boolean {
    let raises = false;
    walk(node, (child) => {
        if (ts.isCallExpression(child) && TOAST.test(child.expression.getText()))
            raises ||= isErrorVariant(property(child.arguments[0], 'variant'));
    });
    return raises;
}

/** The function of the same file that an identifier names. */
function localFunction(identifier: ts.Identifier): FunctionNode | undefined {
    let found: FunctionNode | undefined;
    walk(identifier.getSourceFile(), (node) => {
        if (!found && isFunctionNode(node) && functionName(node) === identifier.text) found = node;
    });
    return found;
}

/** Whether running `node` shows an error, following the functions of the same file. */
function showsError(node: ts.Node, depth = 0): boolean {
    let shows = false;
    walk(node, (child) => {
        if (shows || !ts.isCallExpression(child)) return;
        const callee = child.expression;
        const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
        const [first] = child.arguments;
        if (ERROR_TOAST.test(name)) shows = true;
        else if (TOAST.test(name)) shows = isErrorVariant(property(first, 'variant'));
        else if (ERROR_STATE.test(name)) shows = !!first && !EMPTY.test(first.getText());
        else if (/^set[A-Z]/.test(name)) shows = /^'(error|failed)'$/.test(first?.getText() ?? '');
        else if (depth < 2 && ts.isIdentifier(callee)) {
            const helper = localFunction(callee);
            shows = helper !== undefined && showsError(helper, depth + 1);
        }
    });
    return shows;
}

/** Whether a handler (an inline function or the name of one) shows an error. */
function handlerShows(handler: ts.Node | undefined): boolean {
    if (!handler) return false;
    if (!ts.isIdentifier(handler)) return showsError(handler);
    const named = localFunction(handler);
    return named !== undefined && showsError(named);
}

/** The local name a component gives to one of its props. */
function propName(component: FunctionNode, prop: string): string | undefined {
    const pattern = component.parameters[0]?.name;
    // `function Form(props)`: the prop keeps its name, read as `props.save`.
    if (pattern && ts.isIdentifier(pattern)) return prop;
    if (!pattern || !ts.isObjectBindingPattern(pattern)) return undefined;
    return pattern.elements
        .find((entry) => (entry.propertyName ?? entry.name).getText() === prop)
        ?.name.getText();
}

/** Whether `scope` is a hook, not a component. */
function isHook(scope: ts.Node): boolean {
    return isFunctionNode(scope) && /^use[A-Z]/.test(functionName(scope) ?? '');
}

/** Every place that uses a name inside `scope`. */
function usesOf(scope: ts.Node, name: string): ts.Identifier[] {
    const found: ts.Identifier[] = [];
    walk(scope, (node) => {
        if (ts.isIdentifier(node) && node.text === name) found.push(node);
    });
    return found;
}

/** Whether a component picks a text for a `failed` notice: `{ failed: '…' }[notice]`. */
function showsFailedNotice(component: FunctionNode): boolean {
    const notice = propName(component, 'notice');
    if (!notice) return false;
    let shows = false;
    walk(component, (node) => {
        if (!ts.isElementAccessExpression(node) || node.argumentExpression.getText() !== notice)
            return;
        shows ||= property(node.expression, 'failed') !== undefined;
    });
    return shows;
}

/**
 * The questions the scan asks about one use of an action.
 *
 * @param graph - Resolves the components an action is passed to
 */
export function createEvidence(graph: ModuleGraph) {
    /** The component of a receiver, with the local name it gives to the prop. */
    const componentOf = (file: string, receiver: Receiver) => {
        const component = graph.resolve({ file, expression: receiver.component });
        const name = component && propName(component.node, receiver.prop);
        return component && name ? { file: component.file, node: component.node, name } : undefined;
    };

    /** The callback is owned by the shared form and its notice is rendered in this scope. */
    const byAppForm = (file: string, value: ts.Node, scope: ts.Node): boolean => {
        const entry = outermost(value).parent;
        if (!ts.isPropertyAssignment(entry) && !ts.isShorthandPropertyAssignment(entry))
            return false;
        const options = entry.parent;
        if (!ts.isObjectLiteralExpression(options) || property(options, 'onSave') !== value)
            return false;
        const call = options.parent;
        if (!ts.isCallExpression(call) || call.arguments[0] !== options) return false;
        const hook = graph.resolve({ file, expression: call.expression });
        if (hook?.file !== 'lib/forms/use-app-form.ts' || hook.name !== 'useAppForm') return false;
        const binding = outermost(call).parent;
        if (!ts.isVariableDeclaration(binding) || !ts.isObjectBindingPattern(binding.name))
            return false;
        const notice = binding.name.elements.find(
            (element) => (element.propertyName ?? element.name).getText() === 'noticeProps'
        );
        if (!notice || !ts.isIdentifier(notice.name)) return false;
        return usesOf(scope, notice.name.text).some(({ parent }) => {
            if (!ts.isJsxSpreadAttribute(parent)) return false;
            const { tagName } = parent.parent.parent;
            if (!ts.isIdentifier(tagName)) return false;
            const component = graph.resolve({ file, expression: tagName });
            return (
                component?.file === 'lib/forms/SubmitNotice.tsx' &&
                component.name === 'SubmitNotice'
            );
        });
    };

    /** The action is the variable `name` of `scope`. */
    const byName = (file: string, scope: ts.Node, name: string, depth: number): boolean =>
        usesOf(scope, name).some((node) => {
            const { parent } = node;
            if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
                const member = parent.name.text;
                // A hook that reads the error only hands it over: its caller shows it.
                if (member === 'error' || member === 'isError') return !isHook(scope);
                return byCall(file, parent, scope, depth);
            }
            const receiver = receiverOf(node);
            return receiver !== undefined && byReceiver(file, receiver, false, depth + 1);
        });

    /** `mutate` / `mutateAsync` is called at `callee`. */
    const byCall = (file: string, callee: ts.Node, scope: ts.Node, depth: number): boolean => {
        const call = callee.parent;
        if (!ts.isCallExpression(call) || call.expression !== callee) return false;
        return (
            handlerShows(property(call.arguments[1], 'onError')) || caught(file, call, scope, depth)
        );
    };

    /** The failure of a call is caught, and shown, around it or by who runs its function. */
    const caught = (file: string, call: ts.Node, scope: ts.Node, depth: number): boolean => {
        let child = call;
        for (let parent = call.parent; parent && child !== scope; parent = parent.parent) {
            if (ts.isTryStatement(parent) && parent.tryBlock === child && parent.catchClause)
                return showsError(parent.catchClause.block);
            if (
                ts.isPropertyAccessExpression(parent) &&
                parent.name.text === 'catch' &&
                ts.isCallExpression(parent.parent)
            )
                return handlerShows(parent.parent.arguments[0]);
            if (isFunctionNode(parent)) return byRunner(file, parent, scope, depth + 1);
            child = parent;
        }
        return false;
    };

    /** Who runs `fn` (a caller in the same scope, or a component that gets it) shows it. */
    const byRunner = (file: string, fn: FunctionNode, scope: ts.Node, depth: number): boolean => {
        if (depth > MAX_DEPTH) return false;
        if (byAppForm(file, fn, scope)) return true;
        const receiver = receiverOf(fn);
        if (receiver) return byCallback(file, receiver, depth);
        // `{ mutateAsync: (values) => action.mutateAsync(...) }`: an adapted action.
        if (ts.isPropertyAssignment(fn.parent) && fn.parent.name.getText().startsWith('mutate')) {
            const adapted = outermost(fn.parent.parent);
            const target = receiverOf(adapted);
            if (target) return byReceiver(file, target, false, depth);
            return (
                ts.isVariableDeclaration(adapted.parent) &&
                byName(file, scope, adapted.parent.name.getText(), depth)
            );
        }
        const name = functionName(fn);
        if (!name) return false;
        return usesOf(scope, name).some((node) => {
            if (byAppForm(file, node, scope)) return true;
            if (ts.isCallExpression(node.parent) && node.parent.expression === node)
                return caught(file, node.parent, scope, depth);
            const given = receiverOf(node);
            return given !== undefined && byCallback(file, given, depth);
        });
    };

    /** A component that gets a callback shows the failure of running it. */
    const byCallback = (file: string, receiver: Receiver, depth: number): boolean => {
        if (depth > MAX_DEPTH) return false;
        const target = componentOf(file, receiver);
        if (!target) return false;
        return usesOf(target.node, target.name).some((node) => {
            const isMember =
                ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
            const callee = isMember ? node.parent : node;
            if (byAppForm(target.file, callee, target.node)) return true;
            const forwarded = receiverOf(callee);
            if (forwarded) return byCallback(target.file, forwarded, depth + 1);
            const call = callee.parent;
            return (
                ts.isCallExpression(call) &&
                call.expression === callee &&
                caught(target.file, call, target.node, depth)
            );
        });
    };

    /** The action, or its hook, is a prop of another component. */
    const byReceiver = (
        file: string,
        receiver: Receiver,
        givesHook: boolean,
        depth: number
    ): boolean => {
        const target = depth > MAX_DEPTH ? undefined : componentOf(file, receiver);
        if (!target) return false;
        return givesHook
            ? byHookName(target.file, target.node, target.name, depth)
            : byName(target.file, target.node, target.name, depth);
    };

    /** `scope` calls the hook `name`, which it got as a prop. */
    const byHookName = (file: string, scope: FunctionNode, name: string, depth: number): boolean =>
        usesOf(scope, name).some(
            ({ parent }) =>
                ts.isCallExpression(parent) &&
                parent.expression.getText() === name &&
                byResult(file, scope, parent, depth)
        );

    /** The object `name` is spread into a component that shows the failed notice. */
    const bySpread = (file: string, scope: ts.Node, name: string): boolean =>
        usesOf(scope, name).some(({ parent }) => {
            if (!ts.isJsxSpreadAttribute(parent)) return false;
            const { tagName } = parent.parent.parent;
            const target = ts.isIdentifier(tagName)
                ? graph.resolve({ file, expression: tagName })
                : undefined;
            return target !== undefined && showsFailedNotice(target.node);
        });

    /** The hook is called at `call`, inside `scope`. */
    const byResult = (
        file: string,
        scope: ts.Node,
        call: ts.CallExpression,
        depth = 0
    ): boolean => {
        if (call.arguments.some((arg) => handlerShows(property(arg, 'onError')))) return true;
        const result = outermost(call);
        const target = result.parent;
        if (!ts.isVariableDeclaration(target)) {
            const receiver = receiverOf(call);
            return receiver !== undefined && byReceiver(file, receiver, false, depth + 1);
        }
        if (ts.isIdentifier(target.name))
            return (
                bySpread(file, scope, target.name.text) ||
                byName(file, scope, target.name.text, depth)
            );
        if (!ts.isObjectBindingPattern(target.name)) return false;
        return target.name.elements.some((element) => {
            const member = (element.propertyName ?? element.name).getText();
            if (member === 'error' || member === 'isError') return !isHook(scope);
            if (bySpread(file, scope, element.name.getText())) return true;
            return (
                member.startsWith('mutate') &&
                usesOf(scope, element.name.getText()).some((use) => byCall(file, use, scope, depth))
            );
        });
    };

    return { byReceiver, byHookName, byResult };
}
