import type { VerticalEnum } from '@repo/schemas';
import type { ProposalForm } from './proposal-form';

/** Numeric field identity survives row reordering and component unmounts. */
export type ProposalNumericField =
    | { readonly kind: 'validityDays' }
    | {
          readonly kind: 'quota' | 'limit' | 'quantity';
          readonly vertical: VerticalEnum;
          readonly key: string;
      };

/** User-entered text belongs to the draft, not to the mounted input. */
export interface ProposalNumericDraft {
    readonly field: ProposalNumericField;
    readonly text: string;
}

const fieldId = (field: ProposalNumericField) =>
    field.kind === 'validityDays'
        ? field.kind
        : JSON.stringify([field.kind, field.vertical, field.key]);

/** Returns pending text without coercing empty strings to zero. */
export function getProposalNumericText({
    form,
    field
}: {
    readonly form: Pick<ProposalForm, 'numericDrafts'>;
    readonly field: ProposalNumericField;
}): string | undefined {
    return form.numericDrafts?.find((draft) => fieldId(draft.field) === fieldId(field))?.text;
}

/** Records every edit, including invalid and unfinished input. */
export function setProposalNumericDraft({
    form,
    field,
    text
}: {
    readonly form: ProposalForm;
    readonly field: ProposalNumericField;
    readonly text: string;
}): ProposalForm {
    return {
        ...form,
        numericDrafts: [
            ...(form.numericDrafts ?? []).filter(
                (draft) => fieldId(draft.field) !== fieldId(field)
            ),
            { field, text }
        ]
    };
}

/** Clears drafts only for an explicit domain replacement/removal, never on unmount. */
export function discardProposalNumericDrafts({
    form,
    vertical,
    kinds,
    key
}: {
    readonly form: ProposalForm;
    readonly vertical: VerticalEnum;
    readonly kinds?: readonly ProposalNumericField['kind'][];
    readonly key?: string;
}): ProposalForm {
    return {
        ...form,
        numericDrafts: form.numericDrafts?.filter(
            ({ field }) =>
                field.kind === 'validityDays' ||
                field.vertical !== vertical ||
                (kinds !== undefined && !kinds.includes(field.kind)) ||
                (key !== undefined && field.key !== key)
        )
    };
}

/** Strict integer parsing shared by inline validation and serialization. */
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

/** Resolves stable field identities to current API/form error paths. */
export function proposalNumericFieldPath({
    form,
    field
}: {
    readonly form: ProposalForm;
    readonly field: ProposalNumericField;
}): string {
    if (field.kind === 'validityDays') return 'validityDays';
    const lineIndex = form.lines.findIndex((line) => line.vertical === field.vertical);
    const line = form.lines[lineIndex];
    if (!line) return `lines.${field.vertical}.${field.kind}.${field.key}`;
    const index =
        field.kind === 'quota'
            ? line.entitlements.findIndex((entry) => entry.key === field.key)
            : field.kind === 'limit'
              ? line.limits.findIndex((entry) => entry.key === field.key)
              : line.complements.findIndex((entry) => entry.addonVersionId === field.key);
    const group =
        field.kind === 'quota' ? 'entitlements' : field.kind === 'limit' ? 'limits' : 'complements';
    const suffix = field.kind === 'quota' ? 'quota' : field.kind === 'limit' ? 'value' : 'quantity';
    return `lines.${lineIndex}.${group}.${index < 0 ? field.key : index}.${suffix}`;
}

function valueFor(form: ProposalForm, field: ProposalNumericField): number | null | undefined {
    const text = getProposalNumericText({ form, field });
    if (text !== undefined)
        return parseProposalInteger({
            text,
            min: field.kind === 'validityDays' || field.kind === 'quantity' ? 1 : 0,
            max: field.kind === 'validityDays' ? 365 : undefined
        });
    if (field.kind === 'validityDays') return form.validityDays;
    const line = form.lines.find((entry) => entry.vertical === field.vertical);
    if (field.kind === 'quota')
        return line?.entitlements.find((entry) => entry.key === field.key)?.quota;
    if (field.kind === 'limit') return line?.limits.find((entry) => entry.key === field.key)?.value;
    return line?.complements.find((entry) => entry.addonVersionId === field.key)?.quantity;
}

/** Lists invalid numeric fields, including drafts whose inputs are no longer mounted. */
export function getProposalNumericBlockers({
    form
}: {
    readonly form: ProposalForm;
}): readonly string[] {
    const fields: ProposalNumericField[] = [
        { kind: 'validityDays' },
        ...(form.numericDrafts ?? []).map((draft) => draft.field)
    ];
    for (const line of form.lines) {
        fields.push(
            ...line.entitlements.map((entry) => ({
                kind: 'quota' as const,
                vertical: line.vertical,
                key: entry.key
            })),
            ...line.limits.map((entry) => ({
                kind: 'limit' as const,
                vertical: line.vertical,
                key: entry.key
            })),
            ...line.complements.map((entry) => ({
                kind: 'quantity' as const,
                vertical: line.vertical,
                key: entry.addonVersionId
            }))
        );
    }
    const paths = fields.flatMap((field) => {
        const value = valueFor(form, field);
        const valid =
            (value === null && field.kind === 'quota') ||
            (typeof value === 'number' &&
                Number.isSafeInteger(value) &&
                value >= (field.kind === 'validityDays' || field.kind === 'quantity' ? 1 : 0) &&
                (field.kind !== 'validityDays' || value <= 365));
        return valid ? [] : [proposalNumericFieldPath({ form, field })];
    });
    const amount = parseAmountMinor({ amount: form.amount });
    if (amount === null || amount <= 0) paths.push('amount');
    return [...new Set(paths)];
}

/** Applies validated pending text to a serialization snapshot, without mutating the form. */
export function resolveProposalNumbers({ form }: { readonly form: ProposalForm }): ProposalForm {
    const resolved = (field: ProposalNumericField): number | null => {
        const value = valueFor(form, field);
        if (value === undefined)
            throw new ProposalFormValidationError([proposalNumericFieldPath({ form, field })]);
        return value;
    };
    const required = (field: ProposalNumericField): number => {
        const value = resolved(field);
        if (value === null)
            throw new ProposalFormValidationError([proposalNumericFieldPath({ form, field })]);
        return value;
    };
    return {
        ...form,
        validityDays: required({ kind: 'validityDays' }),
        lines: form.lines.map((line) => {
            const limits = [...line.limits];
            for (const { field } of form.numericDrafts ?? []) {
                if (
                    field.kind === 'limit' &&
                    field.vertical === line.vertical &&
                    !limits.some((entry) => entry.key === field.key)
                ) {
                    const value = resolved(field);
                    if (value !== null && value !== 0) limits.push({ key: field.key, value });
                }
            }
            return {
                ...line,
                entitlements: line.entitlements.map((entry) => ({
                    ...entry,
                    quota: resolved({ kind: 'quota', vertical: line.vertical, key: entry.key })
                })),
                limits: limits
                    .map((entry) => ({
                        ...entry,
                        value: required({ kind: 'limit', vertical: line.vertical, key: entry.key })
                    }))
                    .filter(
                        (entry) =>
                            entry.value !== 0 ||
                            line.baseLimits.some((base) => base.key === entry.key)
                    ),
                complements: line.complements.map((entry) => ({
                    ...entry,
                    quantity: required({
                        kind: 'quantity',
                        vertical: line.vertical,
                        key: entry.addonVersionId
                    })
                }))
            };
        })
    };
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

/** Parses ungrouped peso text into safe integer centavos. */
export function parseAmountMinor({ amount }: { readonly amount: string }): number | null {
    const match = amount.trim().match(/^(\d+)(?:[.,](\d{1,2}))?$/);
    if (!match?.[1]) return null;
    const pesos = Number.parseInt(match[1], 10);
    const cents = Number.parseInt((match[2] ?? '').padEnd(2, '0'), 10) || 0;
    const value = pesos * 100 + cents;
    return Number.isSafeInteger(value) ? value : null;
}
