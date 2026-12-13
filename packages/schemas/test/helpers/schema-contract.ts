/**
 * Shared contract for the CRUD input schemas every entity repeats
 * (HOS-2799 F6, T-6.7).
 *
 * Each `*.crud.schema.test.ts` used to re-assert the same handful of cases for
 * its own delete, restore and update schemas: `{ id }` parses, `force` defaults
 * to `false`, a missing or malformed id is rejected, an empty update is
 * accepted. Those cases are written once here and registered per entity from
 * `test/entities/crud-schemas.contract.test.ts`, which also fails closed when a
 * delete or restore schema exported by the package is missing from it.
 *
 * Entity-specific rules (create fixtures, strict-mode rejections, field
 * refinements, i18n messages of a particular field) stay in the entity's own
 * test file.
 */
import { describe, expect, it } from 'vitest';
import { ZodError, type ZodType } from 'zod';

/** A syntactically valid UUID that no fixture uses as a real row. */
export const CONTRACT_VALID_ID = '550e8400-e29b-41d4-a716-446655440000';

/** Ids every `{ id }` input must refuse: not a UUID, empty, wrong type, null. */
export const CONTRACT_INVALID_IDS: readonly unknown[] = ['not-a-uuid', '', 123, null];

/** Delete input contract for one entity. */
export interface DeleteSchemaContract {
    /** The `*DeleteInputSchema` under test. */
    readonly schema: ZodType;
    /**
     * Whether the schema carries the optional hard-delete `force` flag. Declared,
     * never inferred, so a flag that disappears (or appears) fails the contract.
     */
    readonly forceFlag: boolean;
}

/** Restore input contract for one entity. */
export interface RestoreSchemaContract {
    /** The `*RestoreInputSchema` under test. */
    readonly schema: ZodType;
}

/** Update input contract for one entity. */
export interface UpdateSchemaContract {
    /** The `*UpdateInputSchema` under test. */
    readonly schema: ZodType;
}

/** Input of {@link runSchemaContract}. */
export interface SchemaContractInput {
    /** Entity name, used in the describe title (for example `Amenity`). */
    readonly name: string;
    readonly delete?: DeleteSchemaContract;
    readonly restore?: RestoreSchemaContract;
    readonly update?: UpdateSchemaContract;
}

/** What {@link runSchemaContract} registered, so a registry can count it. */
export interface SchemaContractResult {
    readonly name: string;
    readonly operations: readonly ('delete' | 'restore' | 'update')[];
}

/** Asserts that `schema` refuses `value` with a ZodError. */
function expectRejected(input: { readonly schema: ZodType; readonly value: unknown }): void {
    const result = input.schema.safeParse(input.value);
    expect(result.success, `${JSON.stringify(input.value)} should be rejected`).toBe(false);
    if (!result.success) {
        expect(result.error).toBeInstanceOf(ZodError);
    }
}

/** Registers the generic cases that every `{ id }` input (delete, restore) shares. */
function registerIdCases(input: { readonly schema: ZodType }): void {
    it('rejects a missing id', () => {
        expectRejected({ schema: input.schema, value: {} });
    });

    it.each(CONTRACT_INVALID_IDS.map((id) => [id]))('rejects the invalid id %j', (id) => {
        expectRejected({ schema: input.schema, value: { id } });
    });
}

/**
 * Registers one `describe` block with the generic delete / restore / update
 * cases for an entity.
 *
 * @param input - The entity name and the schemas it exposes.
 * @returns The entity name and the operations registered.
 *
 * @example
 * ```ts
 * runSchemaContract({
 *     name: 'Amenity',
 *     delete: { schema: AmenityDeleteInputSchema, forceFlag: true },
 *     restore: { schema: AmenityRestoreInputSchema },
 *     update: { schema: AmenityUpdateInputSchema }
 * });
 * ```
 */
export function runSchemaContract(input: SchemaContractInput): SchemaContractResult {
    // Computed up front: vitest may run the describe factory after this returns.
    const operations: readonly ('delete' | 'restore' | 'update')[] = [
        ...(input.delete ? (['delete'] as const) : []),
        ...(input.restore ? (['restore'] as const) : []),
        ...(input.update ? (['update'] as const) : [])
    ];

    describe(`schema contract: ${input.name}`, () => {
        const deleteContract = input.delete;
        if (deleteContract) {
            describe('delete input', () => {
                if (deleteContract.forceFlag) {
                    it('accepts { id } and defaults force to false (soft delete)', () => {
                        expect(deleteContract.schema.parse({ id: CONTRACT_VALID_ID })).toEqual({
                            id: CONTRACT_VALID_ID,
                            force: false
                        });
                    });

                    it.each([true, false])('accepts an explicit force: %s', (force) => {
                        expect(
                            deleteContract.schema.parse({ id: CONTRACT_VALID_ID, force })
                        ).toEqual({ id: CONTRACT_VALID_ID, force });
                    });

                    it('rejects a non-boolean force', () => {
                        expectRejected({
                            schema: deleteContract.schema,
                            value: { id: CONTRACT_VALID_ID, force: 'true' }
                        });
                    });

                    it('rejects a force flag sent without an id', () => {
                        expectRejected({ schema: deleteContract.schema, value: { force: true } });
                    });
                } else {
                    it('accepts { id } and adds nothing (no force flag)', () => {
                        expect(deleteContract.schema.parse({ id: CONTRACT_VALID_ID })).toEqual({
                            id: CONTRACT_VALID_ID
                        });
                    });
                }

                registerIdCases({ schema: deleteContract.schema });
            });
        }

        const restoreContract = input.restore;
        if (restoreContract) {
            describe('restore input', () => {
                it('accepts { id } and adds nothing', () => {
                    expect(restoreContract.schema.parse({ id: CONTRACT_VALID_ID })).toEqual({
                        id: CONTRACT_VALID_ID
                    });
                });

                registerIdCases({ schema: restoreContract.schema });
            });
        }

        const updateContract = input.update;
        if (updateContract) {
            describe('update input', () => {
                it('accepts an empty patch and materialises no field', () => {
                    expect(updateContract.schema.parse({})).toEqual({});
                });
            });
        }
    });

    return { name: input.name, operations };
}
