/**
 * @file UserSelectField Component
 *
 * A specialized field component for selecting users with encapsulated search logic.
 * This component wraps EntitySelectField with user-specific configuration and API calls.
 */

import { useTranslations } from '@repo/i18n';
import * as React from 'react';

import { EntityTypeEnum, FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type {
    EntitySelectFieldConfig,
    FieldConfig,
    UserSelectFieldConfig
} from '@/components/entity-form/types/field-config.types';
import { Switch } from '@/components/ui/switch';
import { EntitySelectField } from '../EntitySelectField';
import { loadInitialUsers, loadUsersByIds, searchUsers } from './utils';

/**
 * Props for UserSelectField component
 */
export interface UserSelectFieldProps {
    config: FieldConfig & { typeConfig?: UserSelectFieldConfig };
    value?: string | string[];
    onChange: (value: string | string[] | undefined) => void;
    error?: string;
    className?: string;
    /** Disable interaction while the parent form is submitting. */
    disabled?: boolean;
    /** Set inside a modal dialog, so the option list can be scrolled. */
    modalPopover?: boolean;
}

/**
 * UserSelectField component with encapsulated user search logic
 */
export const UserSelectField = React.forwardRef<HTMLButtonElement, UserSelectFieldProps>(
    ({ config, value, onChange, error, className, disabled, modalPopover }, ref) => {
        // Extract configuration with defaults
        const {
            multiple = false,
            searchMode = 'server', // Users typically use server search due to large datasets
            clearable = true,
            minCharToSearch = 2, // Lower threshold for user search
            searchDebounce = 300,
            itemClassName,
            roleFilter,
            statusFilter,
            allowShowAll = false
        } = config.typeConfig || {};
        const { t } = useTranslations();
        const showAllId = React.useId();
        const [showAll, setShowAll] = React.useState(false);

        // The key, not the array, drives the callbacks: configs are often rebuilt per render.
        const roleKey = showAll ? '' : (roleFilter ?? []).join(',');
        const activeRoles = React.useMemo(() => (roleKey ? roleKey.split(',') : []), [roleKey]);
        const canShowAll = allowShowAll && (roleFilter?.length ?? 0) > 0;

        // Use imported utility function with filters
        const searchUsersCallback = React.useCallback(
            (query: string) => searchUsers(query, { roleFilter: activeRoles, statusFilter }),
            [activeRoles, statusFilter]
        );

        // Use imported utility functions
        const loadUsersByIdsCallback = React.useCallback(loadUsersByIds, []);
        const loadInitialUsersCallback = React.useCallback(
            () => loadInitialUsers({ roleFilter: activeRoles, statusFilter }),
            [activeRoles, statusFilter]
        );

        // Create EntitySelectField configuration
        const entitySelectConfig: FieldConfig & { typeConfig: EntitySelectFieldConfig } = {
            ...config,
            type: FieldTypeEnum.ENTITY_SELECT,
            typeConfig: {
                entityType: EntityTypeEnum.USER,
                searchFn: searchUsersCallback,
                loadByIdsFn: loadUsersByIdsCallback,
                loadAllFn: loadInitialUsersCallback,
                multiple,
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
                disabled={disabled}
                onChange={onChange}
                hasError={!!error}
                errorMessage={error}
                modalPopover={modalPopover}
                sourceKey={roleKey}
                noResultsMessage={
                    canShowAll && !showAll
                        ? t('admin-entities.selects.owner.noResultsFiltered')
                        : undefined
                }
                listFooter={
                    canShowAll ? (
                        <div className="flex items-center gap-2 border-t p-2">
                            <Switch
                                id={showAllId}
                                checked={showAll}
                                onCheckedChange={setShowAll}
                            />
                            <label
                                htmlFor={showAllId}
                                className="cursor-pointer text-sm"
                            >
                                {t('admin-entities.selects.owner.showAll')}
                            </label>
                        </div>
                    ) : undefined
                }
                className={itemClassName ? `${className} ${itemClassName}` : className}
            />
        );
    }
);

UserSelectField.displayName = 'UserSelectField';
