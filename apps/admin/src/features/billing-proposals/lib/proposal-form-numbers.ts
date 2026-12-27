import type { ProposalForm } from './proposal-form';

/** A field owns either its confirmed number or its invalid/unfinished text, never both. */
export type ProposalNumber = number | { readonly invalidText: string };

/** Strict integer parsing shared by editing and validation. */
export function parseProposalInteger({
    text,
    min = 0,
    max = Number.MAX_SAFE_INTEGER
}: {
    readonly text: string;
    readonly min?: number;
    readonly max?: number;
}): number | undefined {
    if (!/^\d+$/.test(text.trim())) return undefined;
    const value = Number(text);
    return Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;
}

/** Replaces the field with the complete result of the latest keystroke. */
export function proposalNumberFromText({
    text,
    min = 0,
    max
}: {
    readonly text: string;
    readonly min?: number;
    readonly max?: number;
}): ProposalNumber {
    return parseProposalInteger({ text, min, max }) ?? { invalidText: text };
}

/** Reads display text from the same field that serialization will validate. */
export function proposalNumberText(value: ProposalNumber | null): string {
    return value === null ? '' : typeof value === 'number' ? String(value) : value.invalidText;
}

/** Validates a confirmed value; invalid text is never coerced into a previous value. */
export function isProposalNumberValid({
    value,
    min = 0,
    max = Number.MAX_SAFE_INTEGER,
    nullable = false
}: {
    readonly value: ProposalNumber | null;
    readonly min?: number;
    readonly max?: number;
    readonly nullable?: boolean;
}): boolean {
    return value === null
        ? nullable
        : typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** Only fields present in the outgoing model can block serialization. */
export function getProposalNumericBlockers({
    form
}: {
    readonly form: ProposalForm;
}): readonly string[] {
    const paths: string[] = [];
    if (!isProposalNumberValid({ value: form.validityDays, min: 1, max: 365 }))
        paths.push('validityDays');
    form.lines.forEach((line, lineIndex) => {
        line.entitlements.forEach((entry, index) => {
            if (!isProposalNumberValid({ value: entry.quota, nullable: true }))
                paths.push(`lines.${lineIndex}.entitlements.${index}.quota`);
        });
        line.limits.forEach((entry, index) => {
            if (!isProposalNumberValid({ value: entry.value }))
                paths.push(`lines.${lineIndex}.limits.${index}.value`);
        });
        line.complements.forEach((entry, index) => {
            if (!isProposalNumberValid({ value: entry.quantity, min: 1 }))
                paths.push(`lines.${lineIndex}.complements.${index}.quantity`);
        });
    });
    const amount = parseAmountMinor({ amount: form.amount });
    if (amount === null || amount <= 0) paths.push('amount');
    return paths;
}

/** Narrows a validated field for the API body without a fallback or overlay. */
export function requireProposalNumber({
    value,
    path
}: {
    readonly value: ProposalNumber;
    readonly path: string;
}): number {
    if (typeof value !== 'number') throw new ProposalFormValidationError([path]);
    return value;
}

/** Field-aware failure shared by create and update serializers. */
export class ProposalFormValidationError extends Error {
    readonly paths: readonly string[];
    readonly errorPath: string | undefined;
    constructor(paths: readonly string[]) {
        super(`Proposal form has blockers: ${paths.join(', ')}`);
        this.name = 'ProposalFormValidationError';
        this.paths = paths;
        this.errorPath = paths[0];
    }
}

/** The amount already has a single text source; parse ungrouped pesos into safe centavos. */
export function parseAmountMinor({ amount }: { readonly amount: string }): number | null {
    const match = amount.trim().match(/^(\d+)(?:[.,](\d{1,2}))?$/);
    if (!match?.[1]) return null;
    const pesos = Number.parseInt(match[1], 10);
    const cents = Number.parseInt((match[2] ?? '').padEnd(2, '0'), 10) || 0;
    const value = pesos * 100 + cents;
    return Number.isSafeInteger(value) ? value : null;
}
