import type { $ZodType, $ZodTypes } from 'zod/v4/core';
import { FieldTypeEnum as Field } from '@/components/entity-form/enums/form-config.enums';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import type { ConsolidatedEntityConfig } from '@/features/accommodations/types/consolidated-config.types';

type Mode = 'create' | 'edit';
type WireType = 'string' | 'number' | 'boolean' | 'object' | 'array';
type FieldDifference = 'unknown-field' | 'missing-required' | 'type-mismatch';
type DifferenceKind =
    | FieldDifference
    | 'contract-key-mismatch'
    | 'invalid-exception'
    | 'invalid-transform'
    | 'missing-body';

/** Wire paths written by the submit adapter for an individual field. */
export type FormTransforms = Readonly<Record<string, readonly { path: string; type?: WireType }[]>>;

/** Narrowly scoped discrepancy verified against the actual submit flow. */
export type FormException = Readonly<{
    field: string;
    kind: FieldDifference;
    reason: string;
    issue?: `HOS-${number}`;
    expiresOn?: string;
}>;

/** Structural request body from the published route contract. */
export type FormBodyContract = Readonly<{
    body: { keys?: readonly string[]; object?: Readonly<Record<string, unknown>> } | null;
}>;

type InputNode = { types: readonly string[]; required: boolean };

function definition(schema: $ZodType): $ZodTypes['_zod']['def'] {
    return (schema as $ZodTypes)._zod.def;
}

function unwrap(schema: $ZodType): $ZodType {
    const def = definition(schema);
    switch (def.type) {
        case 'optional':
        case 'nullable':
        case 'default':
        case 'prefault':
        case 'readonly':
        case 'nonoptional':
        case 'catch':
            return unwrap(def.innerType);
        case 'pipe':
            return unwrap(definition(def.in).type === 'transform' ? def.out : def.in);
        default:
            return schema;
    }
}

function inputTypes(schema: $ZodType): readonly string[] {
    const def = definition(unwrap(schema));
    switch (def.type) {
        case 'union':
            return def.options.flatMap(inputTypes);
        case 'enum':
            return Object.values(def.entries).map((value) => typeof value);
        case 'literal':
            return def.values.map((value) => typeof value);
        case 'record':
            return ['object'];
        case 'date':
            return ['string']; // JSON transport serializes dates.
        case 'tuple':
            return ['array'];
        default:
            return [def.type];
    }
}

function flatten(
    shape: Readonly<Record<string, $ZodType>>,
    prefix = '',
    required = true
): Map<string, InputNode> {
    const nodes = new Map<string, InputNode>();
    for (const [key, schema] of Object.entries(shape)) {
        const path = prefix ? `${prefix}.${key}` : key;
        const def = definition(unwrap(schema));
        const isRequired = required && schema._zod.optin === undefined;
        nodes.set(path, { types: inputTypes(schema), required: isRequired });
        if (def.type === 'object') {
            for (const [childPath, child] of flatten(def.shape, path, isRequired)) {
                nodes.set(childPath, child);
            }
        }
    }
    return nodes;
}

function fieldType(field: FieldConfig): WireType | undefined {
    switch (field.type) {
        case Field.NUMBER:
        case Field.CURRENCY:
            return 'number';
        case Field.SLIDER:
        case Field.RANGE:
            return field.typeConfig && 'range' in field.typeConfig && field.typeConfig.range
                ? 'array'
                : 'number';
        case Field.CHECKBOX:
        case Field.SWITCH:
            return 'boolean';
        case Field.IMAGE:
        case Field.COORDINATES:
        case Field.I18N_TEXT:
        case Field.I18N_TEXTAREA:
            return 'object';
        case Field.GALLERY:
        case Field.VIDEO_GALLERY:
        case Field.SELECT_MULTIPLE:
        case Field.ENTITY_MULTISELECT:
        case Field.BUSINESS_LINES:
            return 'array';
        case Field.HIDDEN:
        case Field.JSON:
        case Field.COMPUTED:
        case Field.FILE:
        case Field.SECTION:
            return undefined;
        default:
            return field.typeConfig && 'multiple' in field.typeConfig && field.typeConfig.multiple
                ? 'array'
                : 'string';
    }
}

function writable(fields: readonly FieldConfig[], mode: Mode): FieldConfig[] {
    return fields.flatMap((field) => {
        if (
            field.readonly ||
            field.viewOnly ||
            (field.editOnly && mode !== 'edit') ||
            (field.modes?.length && !field.modes.includes(mode))
        )
            return [];
        if (field.type === Field.SECTION && field.fields && !field.repeatable) {
            return writable(field.fields, mode);
        }
        return [field];
    });
}

/** Compares the active writable fields with the request schema without running a submit or refinements. */
export function compareFormToSchema({
    config,
    entity,
    mode,
    schema,
    contract,
    transforms = {},
    exceptions = []
}: {
    config: ConsolidatedEntityConfig;
    entity: string;
    mode: Mode;
    schema: $ZodType;
    contract?: FormBodyContract;
    transforms?: FormTransforms;
    exceptions?: readonly FormException[];
}) {
    const differences: {
        entity: string;
        mode: Mode;
        field: string;
        kind: DifferenceKind;
        detail?: string;
    }[] = [];
    const add = (field: string, kind: DifferenceKind, detail?: string) => {
        differences.push({ entity, mode, field, kind, ...(detail ? { detail } : {}) });
    };
    const def = definition(unwrap(schema));
    const keys =
        contract?.body?.keys ??
        (contract?.body?.object &&
            Object.keys(contract.body.object).map((key) => key.replace(/\?$/, '')));
    if (def.type !== 'object' || !keys) {
        add('$body', 'missing-body');
        return { differences };
    }
    const published = new Set(keys);
    for (const key of Object.keys(def.shape)) {
        if (!published.delete(key)) add(key, 'contract-key-mismatch', 'Only in Zod schema');
    }
    for (const key of published) add(key, 'contract-key-mismatch', 'Only in route contract');

    const nodes = flatten(def.shape);
    const fields = filterSectionsByMode(config.sections, mode).flatMap((section) =>
        writable(section.fields, mode)
    );
    const covered = new Set<string>();
    const usedTransforms = new Set<string>();
    for (const field of fields) {
        const targets = Object.hasOwn(transforms, field.id) ? transforms[field.id] : undefined;
        if (targets) usedTransforms.add(field.id);
        for (const target of targets ?? [{ path: field.id }]) {
            const node = nodes.get(target.path);
            if (!node) {
                add(
                    field.id,
                    'unknown-field',
                    targets ? `Output ${target.path} is not accepted` : undefined
                );
                continue;
            }
            covered.add(target.path);
            const type = target.type ?? fieldType(field);
            if (
                type &&
                !node.types.some((accepted) =>
                    [type, 'unknown', 'any', 'custom'].includes(accepted)
                )
            ) {
                add(
                    field.id,
                    'type-mismatch',
                    `${target.path}: sends ${type}, expects ${node.types.join(' or ')}`
                );
            }
        }
    }
    for (const field of Object.keys(transforms)) {
        if (!usedTransforms.has(field) || !transforms[field]?.length)
            add(field, 'invalid-transform');
    }
    if (mode === 'create') {
        for (const [path, node] of nodes) {
            if (
                node.required &&
                ![...covered].some(
                    (field) =>
                        field === path ||
                        path.startsWith(`${field}.`) ||
                        (node.types.includes('object') && field.startsWith(`${path}.`))
                )
            ) {
                add(path, 'missing-required');
            }
        }
    }
    const today = new Date().toISOString().slice(0, 10);
    for (const exception of exceptions) {
        const index = differences.findIndex(
            ({ field, kind }) => field === exception.field && kind === exception.kind
        );
        const expiry = exception.expiresOn;
        if (
            !exception.reason.trim() ||
            (expiry !== undefined &&
                (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) ||
                    !Number.isFinite(Date.parse(expiry)) ||
                    new Date(expiry).toISOString().slice(0, 10) !== expiry ||
                    expiry < today)) ||
            index < 0
        ) {
            add(exception.field, 'invalid-exception');
        } else {
            differences.splice(index, 1);
        }
    }
    return { differences };
}
