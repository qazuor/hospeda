import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * HOS-3390: `billingPeriodEnd` adds a number of UTC months to the start day, so
 * for a MANUAL agreement payer it would answer a wrong period end (Mar 20 → Apr
 * 20, not May 1). Every reader of a payer's period end must use
 * `agreementPeriodEnd`, which for MANUAL answers the agreement calendar (D29).
 * This guard lists every file that still calls `billingPeriodEnd` and the note
 * that declares what it does with an `ACUERDO` row; a new caller fails here
 * until it declares the same.
 */
const SRC_ROOT = resolve(import.meta.dirname, '../../../../src');

const CALLER_NOTES: Readonly<Record<string, string>> = {
    'services/billing/agreement/manual-agreement-calendar.ts':
        'the agreementPeriodEnd bridge: CARD delegates to billingPeriodEnd, MANUAL uses the calendar (D29)',
    'services/billing/insights/charge-projection.ts':
        'never reached by an agreement: priceSubscriptions leaves payer and child unpriced',
    'services/billing/payment/receipt-snapshot.ts':
        'PRINCIPAL branch only; an ACUERDO row diverts to agreementPeriodEnd (A4b.2)',
    'services/billing/payment/card-next-charge-advance.ts': 'CARD payers only',
    'services/billing/notice/mirror-our-cancellation-on-active.ts': 'CARD payers only',
    'services/billing/subscription/s11-service-end.ts':
        'scheduled service end; the ACUERDO branch is A4b.23',
    'services/billing/subscription/register-manual-payment.service.ts':
        'next_charge_at of MP1; the ACUERDO branch is A4b.9',
    'services/billing/subscription/reactivate-suspended.service.ts': 'CARD payers only',
    'services/billing/subscription/manual-payment-reimputation.ts':
        'not used by the payer (A4b.14)',
    'services/billing/subscription/complement-s21-charge.ts': 'never sees a payer',
    'services/integration/translators/translate-covered-period-fact.ts':
        'non-ACUERDO branch only; an ACUERDO row uses agreementPeriodEnd (A4b.2)'
};

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const file = join(dir, name);
        if (name === 'billing-period-end.ts') return [];
        return statSync(file).isDirectory()
            ? sourceFiles(file)
            : name.endsWith('.ts')
              ? [file]
              : [];
    });
}

/** Removes line and block comments while preserving quoted strings and template contents. */
function stripComments(source: string): string {
    let result = '';
    let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
    for (let i = 0; i < source.length; i++) {
        const char = source[i]!;
        const next = source[i + 1];
        if (state === 'line') {
            if (char === '\n') {
                result += char;
                state = 'code';
            }
            continue;
        }
        if (state === 'block') {
            if (char === '*' && next === '/') {
                state = 'code';
                i++;
            }
            continue;
        }
        if (state !== 'code') {
            result += char;
            if (char === '\\') {
                result += next ?? '';
                i++;
                continue;
            }
            if (
                (state === 'single' && char === "'") ||
                (state === 'double' && char === '"') ||
                (state === 'template' && char === '`')
            )
                state = 'code';
            continue;
        }
        if (char === '/' && next === '/') {
            state = 'line';
            i++;
            continue;
        }
        if (char === '/' && next === '*') {
            state = 'block';
            i++;
            continue;
        }
        if (char === "'") state = 'single';
        else if (char === '"') state = 'double';
        else if (char === '`') state = 'template';
        result += char;
    }
    return result;
}

const callers = sourceFiles(SRC_ROOT)
    .filter((file) => /billingPeriodEnd\s*\(\s*\{/.test(stripComments(readFileSync(file, 'utf8'))))
    .map((file) => relative(SRC_ROOT, file).split('\\').join('/'))
    .sort();

describe('billingPeriodEnd callers (HOS-3390)', () => {
    it('every caller of billingPeriodEnd declares what it does with ACUERDO', () => {
        const expected = Object.keys(CALLER_NOTES).sort();
        expect(callers).toEqual(expected);
    });

    it('the guard is not vacuous: the two A4b.2 sites still use billingPeriodEnd for non-ACUERDO', () => {
        expect(callers).toContain('services/billing/payment/receipt-snapshot.ts');
        expect(callers).toContain(
            'services/integration/translators/translate-covered-period-fact.ts'
        );
    });
});
