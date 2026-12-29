/**
 * @file createEntitySelectField
 *
 * One factory for the entity pickers that only differ in the entity they list
 * (HOS-4390). Each picker is `EntitySelectField` plus the functions of its entity.
 */

import * as React from 'react';
import {
    type EntityTypeEnum,
    FieldTypeEnum
} from '@/components/entity-form/enums/form-config.enums';
import type {
    BaseEntitySelectFieldConfig,
    EntitySelectFieldConfig,
    FieldConfig,
    SelectOption
} from '@/components/entity-form/types/field-config.types';
import { cn } from '@/lib/utils';
import { EntitySelectField } from '../EntitySelectField';

/** Props of a picker built by {@link createEntitySelectField}. */
export interface CreatedEntitySelectFieldProps<TConfig extends BaseEntitySelectFieldConfig> {
    readonly config: FieldConfig & { typeConfig?: TConfig };
    readonly value?: string | string[];
    readonly onChange: (value: string | string[] | undefined) => void;
    readonly error?: string;
    readonly className?: string;
}

/** What one entity brings to its picker. */
export interface CreateEntitySelectFieldInput {
    /** Asks the server for the entities whose name matches. */
    readonly search: (query: string) => Promise<SelectOption[]>;
    /** Resolves stored ids to their labels, so an edit shows a name and not an id. */
    readonly loadByIds: (ids: string[]) => Promise<SelectOption[]>;
    /** First options, shown before anything is typed. */
    readonly loadInitial: () => Promise<SelectOption[]>;
    readonly labels: {
        /** Component name in React DevTools. */
        readonly displayName: string;
        /** Entity named by the texts of the list. */
        readonly entityType: EntityTypeEnum;
    };
}

/**
 * Builds the picker of one entity.
 *
 * @param input - The option functions and the labels of the entity.
 * @returns A field component with a server-side search.
 */
export function createEntitySelectField<
    TConfig extends BaseEntitySelectFieldConfig = BaseEntitySelectFieldConfig
>({ search, loadByIds, loadInitial, labels }: CreateEntitySelectFieldInput) {
    const Field = React.forwardRef<HTMLButtonElement, CreatedEntitySelectFieldProps<TConfig>>(
        ({ config, value, onChange, error, className }, ref) => {
            const {
                multiple = false,
                searchMode = 'server',
                clearable = true,
                minCharToSearch = 2,
                searchDebounce = 300,
                itemClassName
            }: BaseEntitySelectFieldConfig = config.typeConfig ?? {};

            const entitySelectConfig: FieldConfig & { typeConfig: EntitySelectFieldConfig } = {
                ...config,
                type: FieldTypeEnum.ENTITY_SELECT,
                typeConfig: {
                    entityType: labels.entityType,
                    searchFn: search,
                    loadByIdsFn: loadByIds,
                    loadAllFn: loadInitial,
                    multiple,
                    maxItems:
                        config.typeConfig &&
                        'maxItems' in config.typeConfig &&
                        typeof config.typeConfig.maxItems === 'number'
                            ? config.typeConfig.maxItems
                            : undefined,
                    searchable: true,
                    clearable,
                    minSearchLength: minCharToSearch,
                    searchDebounceMs: searchDebounce,
                    searchMode,
                    showAllWhenEmpty: true
                }
            };

            return (
                <EntitySelectField
                    ref={ref}
                    config={entitySelectConfig}
                    value={value}
                    onChange={onChange}
                    hasError={!!error}
                    errorMessage={error}
                    showSearchMinimum
                    className={cn(className, itemClassName)}
                />
            );
        }
    );
    Field.displayName = labels.displayName;
    return Field;
}
