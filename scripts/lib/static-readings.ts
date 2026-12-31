/**
 * What the string reader of `static-strings.ts` hands around: readings, origins and what each
 * one assumes (HOS-3966).
 */
import type ts from 'typescript';
import type { Bindings } from './static-ts.js';

/** Stands for a piece of a string that cannot be known without running the code. */
export const WILDCARD = '${*}';

export type Facts = ReadonlyMap<string, string>;

/** What a reading takes for granted, and the parameters it depends on. */
export interface Assumption {
    readonly facts: Facts;
    readonly free: ReadonlySet<ts.ParameterDeclaration>;
}

/** One string the expression can hold; `null` when it can be `undefined`. */
export interface Reading extends Assumption {
    readonly text: string | null;
}

/** The expression a value comes from once names are followed; `null` when it is absent. */
export interface Origin extends Assumption {
    readonly node: ts.Node | null;
    readonly bindings: Bindings;
    /** Its type, when it is known better than from `node`. */
    readonly type?: ts.Type;
}

/** Whether a condition holds in one of the ways the code can run. */
export interface Answer extends Assumption {
    readonly holds: boolean;
}

/** Assumes nothing. */
export const NOTHING: Assumption = { facts: new Map(), free: new Set() };
/** Joins two assumptions, or returns null when they contradict each other. */
export function joinAssumptions(a: Assumption, b: Assumption): Assumption | null {
    const facts = new Map(a.facts);
    for (const [key, value] of b.facts) {
        if (facts.has(key) && facts.get(key) !== value) return null;
        facts.set(key, value);
    }
    return { facts, free: new Set([...a.free, ...b.free]) };
}

/** Adds an assumption to each origin and drops the ones that contradict it. */
export function withAssumption(items: readonly Origin[], extra: Assumption): Origin[] {
    return items.flatMap((item) => {
        const joined = joinAssumptions(item, extra);
        return joined ? [{ ...item, ...joined }] : [];
    });
}

/** Adds an assumption to each answer and drops the ones that contradict it. */
export function withAnswers(answers: readonly Answer[], extra: Assumption): Answer[] {
    return answers.flatMap((answer) => {
        const joined = joinAssumptions(answer, extra);
        return joined ? [{ ...joined, holds: answer.holds }] : [];
    });
}
