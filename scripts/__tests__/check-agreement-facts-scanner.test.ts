/**
 * @fileoverview The `agreement-child-emits-no-fact` scanner (HOS-3547): one planted fixture per way
 * of emitting an agreement child's billing fact, the shapes that must stay green, and the counted
 * allowlist. The blind spots it declares are in the header of `rules-agreement-facts.ts`.
 */
import { describe, expect, it } from 'vitest';
import { PACKAGE_SCANNER_RULES, run } from '../check-package-scanners.js';
import {
    type OverlayEdit,
    overlay,
    readReal,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const BILLING = 'packages/service-core/src/services/billing';
const PLANT = `${BILLING}/zz-planted.ts`;
const rules = PACKAGE_SCANNER_RULES.filter(({ id }) => id === 'agreement-child-emits-no-fact');

function violations(edits: readonly OverlayEdit[]): readonly string[] {
    const [result] = run({ rules, overrides: overlay(edits), cache: SHARED_CACHE }).results;
    if (!result) throw new Error('The rule did not run');
    return result.violations;
}
const planted = (lines: readonly string[]) => violations([{ path: PLANT, add: lines.join('\n') }]);

/** Adds code before the first line of a real file. */
function prepended(name: string, code: string): OverlayEdit {
    const path = `${BILLING}/${name}`;
    const head = readReal(path).slice(0, 40);
    return { path, from: head, to: `${code}\n${head}` };
}
const NO_SKIP = 'emits a billing fact without an agreement-child skip';
const CHILD_EMITTER =
    'export function zz(child: never) { emitBillingFact({ fact: { subscriptionId: child } as never }); }';

describe('agreement-child-emits-no-fact reports each bypass at its line', () => {
    it.each([
        [
            'a second emitter in a file that already skips',
            [
                'function a(row) { if (!isAgreementChild(row)) emitBillingFact({ fact: {} }); }',
                'function b() { emitBillingFact({ fact: {} }); }'
            ]
        ],
        [
            'an import alias',
            ['import { emitBillingFact as send } from "./sink";', 'send({ fact: {} });']
        ],
        [
            'a namespace call',
            ['import * as facts from "./sink";', 'facts.emitBillingFact({ fact: {} });']
        ],
        [
            'a skip whose answer is ignored',
            ['isAgreementChild(row);', 'emitBillingFact({ fact: {} });']
        ],
        [
            'a skip whose answer is voided',
            ['void isAgreementChild(row);', 'emitBillingFact({ fact: {} });']
        ],
        [
            'a skip that only a nested function uses',
            [
                'function a(rows) { const own = rows.filter((row) => !isAgreementChild(row));',
                'emitBillingFact({ fact: {} }); }'
            ]
        ],
        [
            'the ACUERDO literal next to the id of a child',
            [
                'function a(child) {',
                'emitBillingFact({ fact: { subscriptionClass: "ACUERDO", subscriptionId: child.id } }); }'
            ]
        ],
        [
            'a variable nobody built',
            ['const fact = { subscriptionId: child.id };', 'emitBillingFact({ fact });']
        ],
        [
            'a variable named like a fact built in another function',
            [
                'function a() { const fact = buildSuspendedFact({}); if (fact) emitBillingFact({ fact }); }',
                'function b(child) { const fact = { id: child.id }; emitBillingFact({ fact }); }'
            ]
        ],
        [
            'a built fact shadowed by another one in an inner block',
            [
                'function a(child) { const fact = buildSuspendedFact({});',
                '{ const fact = { id: child.id }; emitBillingFact({ fact }); } }'
            ]
        ],
        [
            'a parameter named like a built fact',
            [
                'const fact = buildSuspendedFact({});',
                'function b(fact) { emitBillingFact({ fact }); }'
            ]
        ]
    ])('%s', (_name, lines) => {
        expect(planted(lines)).toEqual([`${PLANT}:2: ${NO_SKIP}`]);
    });

    it.each([
        ['optional', 'ports.billingFacts?.emit({ kind: "RECOVERED" });'],
        ['bracket', 'ports["billingFacts"].emit({ kind: "RECOVERED" });'],
        ['by its own name', 'sink.emit({ kind: "RECOVERED" });'],
        ['guarded', 'if (!isAgreementChild(row)) ports.billingFacts?.emit({});']
    ])('a direct emit on the sink: %s', (_name, line) => {
        expect(planted([line])).toEqual([
            `${PLANT}:1: emits on the billing fact sink without emitBillingFact`
        ]);
    });
});

describe('agreement-child-emits-no-fact accepts', () => {
    it.each([
        [
            'a used skip',
            'function a(r) { if (!isAgreementChild(r)) emitBillingFact({ fact: {} }); }'
        ],
        [
            'an early return',
            'function a(r) { if (isAgreementChild(r)) return; emitBillingFact({}); }'
        ],
        [
            'a fact built in the same function',
            'function a() { const f = buildSuspendedFact({}); if (f) emitBillingFact({ fact: f }); }'
        ],
        ['an emit of something else', 'events.emit({ kind: "RECOVERED" });']
    ])('%s', (_name, line) => {
        expect(planted([line])).toEqual([]);
    });
});

describe('the allowlist counts sites', () => {
    it.each([
        'payment/credit-payment.service.ts',
        'payment/record-charge-fact.service.ts',
        'addon/addon-fact-emit.ts',
        'agreement/activate-agreement-payer.ts',
        'subscription/end-scheduled-services.service.ts'
    ])('one more emitter in %s fails', (name) => {
        const found = violations([prepended(name, CHILD_EMITTER)]);
        expect(found).toHaveLength(1);
        expect(found[0]).toContain(
            `${name}: 2 billing fact sites without an agreement-child skip, the allowlist declares 1`
        );
    });

    it('an entry whose file no longer emits fails', () => {
        const path = `${BILLING}/addon/addon-fact-emit.ts`;
        const found = violations([
            { path, from: 'if (fact) emitBillingFact(', to: 'if (fact) skipped(' }
        ]);
        expect(found).toHaveLength(1);
        expect(found[0]).toContain('0 billing fact sites');
    });

    it('a direct sink emit in a listed file fails', () => {
        const name = 'payment/credit-payment.service.ts';
        expect(violations([prepended(name, 'ports.billingFacts?.emit({});')])).toEqual([
            `${BILLING}/${name}:1: emits on the billing fact sink without emitBillingFact`
        ]);
    });
});
