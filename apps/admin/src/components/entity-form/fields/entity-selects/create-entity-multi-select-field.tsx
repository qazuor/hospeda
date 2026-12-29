import { forwardRef, useCallback } from 'react';
import {
    type EntityTypeEnum,
    FieldTypeEnum
} from '@/components/entity-form/enums/form-config.enums';
import type { FieldConfig, SelectOption } from '@/components/entity-form/types/field-config.types';
import { cn } from '@/lib/utils';
import { EntitySelectField } from '../EntitySelectField';

/** Props shared by catalog pickers, including explicit form error overrides. */
export interface CatalogFieldProps<T> {
    readonly config: FieldConfig & { typeConfig?: T };
    readonly value?: string | string[];
    readonly onChange: (value: string | string[] | undefined) => void;
    readonly error?: string;
    readonly hasError?: boolean;
    readonly errorMessage?: string;
    readonly disabled?: boolean;
    readonly required?: boolean;
    readonly className?: string;
}

const noRemoteSearch = async () => [];

/** Builds a multi-select backed by a prefetched catalog. */
export function createEntityMultiSelectField<
    T extends {
        multiple?: boolean;
        clearable?: boolean;
        itemClassName?: string;
        applicableVertical?: string;
    }
>({
    entityType,
    displayName,
    loadAll,
    loadByIds
}: {
    readonly entityType: EntityTypeEnum;
    readonly displayName: string;
    readonly loadAll: (options: {
        readonly applicableVertical?: string;
    }) => Promise<SelectOption[]>;
    readonly loadByIds: (ids: string[]) => Promise<SelectOption[]>;
}) {
    const Field = forwardRef<HTMLButtonElement, CatalogFieldProps<T>>(
        (
            {
                config,
                value,
                onChange,
                error,
                hasError,
                errorMessage,
                disabled,
                required,
                className
            },
            ref
        ) => {
            const {
                multiple = true,
                clearable = true,
                itemClassName,
                applicableVertical
            } = config.typeConfig ?? {};
            const loadCatalog = useCallback(
                () => loadAll({ applicableVertical }),
                [applicableVertical]
            );
            return (
                <EntitySelectField
                    ref={ref}
                    config={{
                        ...config,
                        type: FieldTypeEnum.ENTITY_SELECT,
                        typeConfig: {
                            entityType,
                            searchFn: noRemoteSearch,
                            loadAllFn: loadCatalog,
                            loadByIdsFn: loadByIds,
                            multiple,
                            searchable: true,
                            clearable,
                            searchMode: 'client',
                            showAllWhenEmpty: true
                        }
                    }}
                    value={value}
                    onChange={onChange}
                    hasError={hasError ?? !!error}
                    errorMessage={errorMessage ?? error}
                    disabled={disabled}
                    required={required}
                    className={cn(className, itemClassName)}
                />
            );
        }
    );
    Field.displayName = displayName;
    return Field;
}
