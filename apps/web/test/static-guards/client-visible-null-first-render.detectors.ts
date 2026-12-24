/**
 * @file client-visible-null-first-render.detectors.ts
 * @description Text heuristics of the `client-visible-null-first-render` guard:
 * given a component body, name the state variable that makes its first render
 * `null`. What they check and what they miss is documented on the guard.
 *
 * @module test/static-guards/client-visible-null-first-render.detectors
 */

/** State bindings seeded with a literal, mapped to that literal. */
function findLiteralSeeds(body: string): ReadonlyMap<string, string> {
    const bindingRe =
        /const\s*\[\s*(\w+)\s*,\s*\w+\s*]\s*=\s*useState(?:<[^()]*>)?\(\s*(\[\s*]|null|false|true|''|""|0|'\w+')\s*\)/g;
    return new Map([...body.matchAll(bindingRe)].map((match) => [match[1], match[2]]));
}

/** An `if` sitting directly in the component body, not in a nested block. */
interface TopLevelIf {
    readonly condition: string;
    /** The source right after the condition's closing paren. */
    readonly consequent: string;
}

/** Collects the component body's own `if` statements, in source order. */
function findTopLevelIfs(body: string): readonly TopLevelIf[] {
    const code = body.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
    const found: TopLevelIf[] = [];
    let depth = 0;
    for (let i = 0; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}') depth--;
        if (depth !== 1) continue;

        const opening = /^\bif\s*\(/.exec(code.slice(i, i + 8));
        if (!opening || /\w/.test(code[i - 1] ?? '')) continue;

        const start = i + opening[0].length;
        let parens = 1;
        let end = start;
        for (; end < code.length && parens > 0; end++) {
            if (code[end] === '(') parens++;
            else if (code[end] === ')') parens--;
        }
        found.push({ condition: code.slice(start, end - 1), consequent: code.slice(end) });
        i = end - 1;
    }
    return found;
}

/**
 * The HOS-3222 shape: a top-level `return null` whose condition is satisfied by
 * a state variable still holding its empty seed.
 *
 * @returns The offending state variable's name, or `null` if the body is clean.
 */
function findEmptySeededNullReturn(body: string): string | null {
    const seeds = findLiteralSeeds(body);

    for (const { condition, consequent } of findTopLevelIfs(body)) {
        if (/^\s*\{?\s*return null\s*;/.test(consequent)) {
            for (const [name, seed] of seeds) {
                if (seed === 'true' || /^'\w/.test(seed)) continue;
                const emptinessTest = new RegExp(
                    `!\\s*${name}\\b(?!\\s*[!=]==)|(?<![.\\w])${name}(\\??\\.length)?\\s*===?\\s*(null|false|0\\b|''|"")|(?<![.\\w])!\\s*${name}\\??\\.length\\b`
                );
                if (emptinessTest.test(condition)) return name;
            }
            continue;
        }

        const seedMatch = /^\s*(\w+)\s*===\s*('\w+')\s*$/.exec(condition);
        const rendersMarkup = /^\s*\{?\s*return\s*[(<]/.test(consequent);
        if (seedMatch && rendersMarkup && seeds.get(seedMatch[1]) === seedMatch[2]) break;
    }
    return null;
}

/**
 * The bug shape itself, in its two mirrored spellings:
 *   - a state variable seeded `true` (i.e. "loading" by default) with an
 *     unconditional `if (<var>) { return null; }` (HOS-1031);
 *   - a state variable seeded `false` (i.e. "not mounted/ready yet") with an
 *     unconditional `if (!<var>) { return null; }` (HOS-2392:
 *     `PromotionWindowStatus.client.tsx` waits for the client clock this way,
 *     so the venue detail page's «Ahora» badge never hydrated).
 *
 * @returns The offending state variable's name, or `null` if the body is clean.
 */
export function findNullOnLoadVariable(body: string): string | null {
    const shapes = [
        { seed: 'true', negation: '' },
        { seed: 'false', negation: '!\\s*' }
    ] as const;

    for (const { seed, negation } of shapes) {
        const stateBindingRe = new RegExp(
            `const\\s*\\[\\s*(\\w+)\\s*,\\s*set\\w+\\s*]\\s*=\\s*useState(?:<[^>]*>)?\\(\\s*${seed}\\s*\\)`,
            'g'
        );
        let bindingMatch: RegExpExecArray | null;
        // biome-ignore lint/suspicious/noAssignInExpressions: standard regex-exec loop
        while ((bindingMatch = stateBindingRe.exec(body))) {
            const varName = bindingMatch[1];
            const nullReturnRe = new RegExp(
                `if\\s*\\(\\s*${negation}${varName}\\s*\\)\\s*\\{?\\s*return null\\s*;`
            );
            if (nullReturnRe.test(body)) return varName;
        }
    }
    return findEmptySeededNullReturn(body);
}
