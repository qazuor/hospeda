/**
 * @file EntitySelectField Component
 *
 * A field component for selecting entities with search functionality using the official shadcn/ui Combobox pattern.
 * This component provides a searchable dropdown for selecting entities from an API.
 */

import { useTranslations } from '@repo/i18n';
import { CheckIcon, ChevronsUpDownIcon, CloseIcon, LoaderIcon } from '@repo/icons';
import * as React from 'react';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { EntitySelectFieldConfig } from '@/components/entity-form/types/field-config.types';
import { Button } from '@/components/ui/button';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useToast } from '@/components/ui/ToastProvider';
import { Label } from '@/components/ui-wrapped';
import { cn } from '@/lib/utils';

import type { FieldConfig, SelectOption } from '../types/field-config.types';
import { filterClientOptions } from './entity-selects/utils/option-search-terms';

/**
 * Props for the EntitySelectField component
 */
export interface EntitySelectFieldProps {
    /** Label resolved independently for the current single selection. */
    readonly resolvedSelectionLabel?: string;
    /** Field configuration */
    config: FieldConfig;
    /** Current field value */
    value?: string | string[];
    /**
     * Change handler. A cleared single select reports `undefined`, never `''`:
     * an empty string fails every `uuid().nullish()` schema, so «Limpiar
     * selección» could never be saved (HOS-3140).
     */
    onChange?: (value: string | string[] | undefined) => void;
    /** Whether the field is disabled */
    disabled?: boolean;
    /** Whether the field is required */
    required?: boolean;
    /** Whether the field is in a loading state */
    loading?: boolean;
    /** Whether the field has an error */
    hasError?: boolean;
    /** Error message to display */
    errorMessage?: string;
    /** Additional CSS classes */
    className?: string;
    /**
     * Renders the option list as a modal popover. Needed inside a modal dialog:
     * the list is portaled outside it, so the dialog's scroll lock would swallow
     * the mouse wheel (HOS-3243). Leave unset on plain pages.
     */
    modalPopover?: boolean;
    /**
     * Identifies what the option functions list. When it changes, the loaded
     * options are dropped, the initial load and the search for the typed text run
     * again, and answers of the previous source are ignored. The selection stays.
     */
    sourceKey?: string;
    /** Shown instead of the generic "no results" text. */
    noResultsMessage?: string;
    /** Explains why a short remote query has not run yet. */
    readonly showSearchMinimum?: boolean;
    /** Rendered under the option list, inside the popover. */
    listFooter?: React.ReactNode;
}

/**
 * EntitySelectField component using the official shadcn/ui Combobox pattern
 */
export const EntitySelectField = React.forwardRef<HTMLButtonElement, EntitySelectFieldProps>(
    (
        {
            config,
            value,
            onChange,
            disabled = false,
            required = false,
            loading = false,
            hasError = false,
            errorMessage,
            className,
            modalPopover = false,
            sourceKey = '',
            noResultsMessage,
            showSearchMinimum,
            resolvedSelectionLabel,
            listFooter,
            ...props
        },
        ref
    ) => {
        // Extract configuration
        const { id, label, description, placeholder, typeConfig } = config;
        // ENTITY_MULTISELECT shares the same typeConfig shape as ENTITY_SELECT
        const isEntitySelectType =
            config.type === FieldTypeEnum.ENTITY_SELECT ||
            config.type === FieldTypeEnum.ENTITY_MULTISELECT;
        const entityConfig = isEntitySelectType ? (typeConfig as EntitySelectFieldConfig) : null;
        const searchMinimum = (entityConfig?.minSearchLength || 1) + 1;

        // Hooks
        const { addToast } = useToast();
        const { t, tPlural } = useTranslations();

        // Component state
        const [open, setOpen] = React.useState(false);
        const [searchQuery, setSearchQuery] = React.useState('');
        const [searchOptions, setSearchOptions] = React.useState<SelectOption[]>([]);
        const [selectedOptions, setSelectedOptions] = React.useState<SelectOption[]>([]);
        const [allOptions, setAllOptions] = React.useState<SelectOption[]>([]); // For client-side search
        const [isSearching, setIsSearching] = React.useState(false);

        // Refs for stable function references
        const searchFnRef = React.useRef(entityConfig?.searchFn);
        const loadByIdsFnRef = React.useRef(entityConfig?.loadByIdsFn);
        const loadAllFnRef = React.useRef(entityConfig?.loadAllFn);
        const loadedValuesRef = React.useRef<string>('');
        const loadedAllRef = React.useRef<boolean>(false);
        const searchTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
        const sourceKeyRef = React.useRef(sourceKey);
        const searchQueryRef = React.useRef('');
        // Number of the latest search; an answer to an older one is dropped.
        const searchSequenceRef = React.useRef(0);

        // Update refs when functions change
        React.useEffect(() => {
            searchFnRef.current = entityConfig?.searchFn;
            loadByIdsFnRef.current = entityConfig?.loadByIdsFn;
            loadAllFnRef.current = entityConfig?.loadAllFn;
        }, [entityConfig?.searchFn, entityConfig?.loadByIdsFn, entityConfig?.loadAllFn]);

        // Declared before the initial load, which then runs again for the new source.
        // `selectedOptions` is left alone on purpose.
        React.useEffect(() => {
            if (sourceKeyRef.current === sourceKey) {
                return;
            }
            sourceKeyRef.current = sourceKey;
            loadedAllRef.current = false;
            searchSequenceRef.current += 1;
            setAllOptions([]);
            setSearchOptions([]);
            // The debounced search for the typed text ends this state.
            setIsSearching(searchQueryRef.current.trim() !== '');
        }, [sourceKey]);

        // Determine if multiple selection is allowed
        const isMultiple =
            config.type === FieldTypeEnum.ENTITY_MULTISELECT || entityConfig?.multiple || false;
        const values = Array.isArray(value) ? value : value ? [value] : [];

        // IDs for accessibility
        const fieldId = `field-${id}`;
        const descriptionId = description ? `${fieldId}-description` : undefined;
        const errorId = hasError && errorMessage ? `${fieldId}-error` : undefined;

        // Load selected options by IDs
        React.useEffect(() => {
            // Use a sorted copy to build the stable key — never mutate the
            // `values` array derived from the `value` prop.
            const valuesKey = [...values].sort().join(',');

            // Skip if we've already loaded options for these exact values
            if (loadedValuesRef.current === valuesKey) {
                return;
            }

            if (values.length > 0) {
                // First, try to find options in our existing data (allOptions or searchOptions)
                const availableOptions = [...allOptions, ...searchOptions];
                const foundOptions = values
                    .map((val) => availableOptions.find((opt) => opt.value === val))
                    .filter(Boolean) as SelectOption[];

                // If we found all needed options locally, use them
                if (foundOptions.length === values.length) {
                    setSelectedOptions(foundOptions);
                    loadedValuesRef.current = valuesKey;
                    return;
                }

                // Only call API if we don't have all the options locally
                if (loadByIdsFnRef.current) {
                    loadByIdsFnRef
                        .current(values)
                        .then((newOptions) => {
                            // Only update if the values haven't changed while we were loading
                            const currentValuesKey = [...values].sort().join(',');
                            if (currentValuesKey === valuesKey) {
                                setSelectedOptions(newOptions);
                                loadedValuesRef.current = valuesKey;
                            }
                        })
                        .catch((error) => {
                            const errorMsg = t('ui.entitySelect.errors.failedToLoadSelected', {
                                error: error.message || t('ui.entitySelect.errors.unknownError')
                            });
                            addToast({
                                title: t('ui.entitySelect.errors.loadingSelection'),
                                message: errorMsg,
                                variant: 'error'
                            });
                        });
                }
            } else if (values.length === 0) {
                // Clear options if no values
                setSelectedOptions([]);
                loadedValuesRef.current = '';
            }
        }, [values, allOptions, searchOptions, addToast, t]);

        // Search function with debouncing (defined early to avoid hoisting issues)
        const performSearch = React.useCallback(
            async (query: string) => {
                searchSequenceRef.current += 1;
                const sequence = searchSequenceRef.current;
                setIsSearching(false);
                const searchMode = entityConfig?.searchMode || 'server';

                if (searchMode === 'client') {
                    // Client-side search: filter from allOptions

                    if (query.trim() === '') {
                        // Show all options when empty if configured
                        if (entityConfig?.showAllWhenEmpty) {
                            setSearchOptions(allOptions);
                        } else {
                            setSearchOptions([]);
                        }
                        return;
                    }

                    const filtered = filterClientOptions({ options: allOptions, query });
                    setSearchOptions(filtered);
                    return;
                }

                // Server-side search
                if (!entityConfig?.searchFn) {
                    return;
                }

                if (query.length < searchMinimum) {
                    // Show all options when empty if configured and we have them
                    if (
                        query.length === 0 &&
                        entityConfig?.showAllWhenEmpty &&
                        allOptions.length > 0
                    ) {
                        setSearchOptions(allOptions);
                    } else {
                        setSearchOptions([]);
                    }
                    return;
                }

                setIsSearching(true);
                try {
                    const results = await entityConfig.searchFn(query);
                    if (sequence !== searchSequenceRef.current) return;
                    setSearchOptions(results);
                } catch (error) {
                    if (sequence !== searchSequenceRef.current) return;
                    const errorMsg = t('ui.entitySelect.errors.searchError', {
                        error:
                            error instanceof Error
                                ? error.message
                                : t('ui.entitySelect.errors.unknownError')
                    });
                    addToast({
                        title: t('ui.entitySelect.errors.searchFailed'),
                        message: errorMsg,
                        variant: 'error'
                    });
                    setSearchOptions([]);
                } finally {
                    if (sequence === searchSequenceRef.current) setIsSearching(false);
                }
            },
            [entityConfig, searchMinimum, allOptions, addToast, t]
        );

        // Load all options for client-side search or initial options for server-side search
        React.useEffect(() => {
            if (!loadedAllRef.current && loadAllFnRef.current) {
                loadAllFnRef
                    .current()
                    .then((options) => {
                        if (sourceKey !== sourceKeyRef.current) return;
                        setAllOptions(options);
                        loadedAllRef.current = true;

                        // Set search options when loaded if showAllWhenEmpty is enabled.
                        // A typed text keeps its own results.
                        if (entityConfig?.showAllWhenEmpty && !searchQueryRef.current.trim()) {
                            setSearchOptions(options);
                        }
                    })
                    .catch((error) => {
                        if (sourceKey !== sourceKeyRef.current) return;
                        const errorMsg = t('ui.entitySelect.errors.failedToLoadOptions', {
                            entityType: entityConfig?.entityType?.toLowerCase() || 'opciones',
                            error: error.message || t('ui.entitySelect.errors.unknownError')
                        });
                        addToast({
                            title: t('ui.entitySelect.errors.loadingOptions'),
                            message: errorMsg,
                            variant: 'error'
                        });
                        setAllOptions([]);
                        setSearchOptions([]);
                    });
            }
        }, [addToast, entityConfig?.entityType, entityConfig?.showAllWhenEmpty, sourceKey, t]);

        // Initial search trigger for client mode only
        React.useEffect(() => {
            const searchMode = entityConfig?.searchMode || 'server';

            // Only for client mode: show all options when search is empty
            if (
                searchMode === 'client' &&
                entityConfig?.showAllWhenEmpty &&
                allOptions.length > 0 &&
                searchQuery.trim() === ''
            ) {
                setSearchOptions(allOptions);
            }
        }, [allOptions, entityConfig?.searchMode, entityConfig?.showAllWhenEmpty, searchQuery]);

        // Trigger search when popover opens
        React.useEffect(() => {
            if (
                open &&
                entityConfig?.searchMode === 'client' &&
                entityConfig?.showAllWhenEmpty &&
                !searchQuery.trim()
            ) {
                performSearch('');
            }
        }, [
            open,
            entityConfig?.searchMode,
            entityConfig?.showAllWhenEmpty,
            searchQuery,
            performSearch
        ]);

        // Initial trigger for client mode when component mounts
        React.useEffect(() => {
            const searchMode = entityConfig?.searchMode || 'server';

            if (searchMode === 'client' && entityConfig?.showAllWhenEmpty) {
                // Trigger search after a small delay to ensure everything is loaded
                const timeout = setTimeout(() => {
                    performSearch('');
                }, 100);
                return () => clearTimeout(timeout);
            }
            return undefined;
        }, [entityConfig?.searchMode, entityConfig?.showAllWhenEmpty, performSearch]); // Only run when these change

        // Debounced search effect
        React.useEffect(() => {
            if (searchTimeoutRef.current) {
                clearTimeout(searchTimeoutRef.current);
            }

            // Always perform search, even with empty query (for showAllWhenEmpty)
            searchTimeoutRef.current = setTimeout(() => {
                performSearch(searchQuery);
            }, 300);

            return () => {
                if (searchTimeoutRef.current) {
                    clearTimeout(searchTimeoutRef.current);
                }
            };
        }, [searchQuery, performSearch]);

        const handleQueryChange = (query: string) => {
            searchQueryRef.current = query;
            setSearchQuery(query);
        };

        // Handle selection
        const handleSelect = (selectedValue: string) => {
            // Handle clear selection
            if (selectedValue === '__CLEAR_SELECTION__') {
                onChange?.(isMultiple ? [] : undefined);
                setOpen(false);
                return;
            }

            if (isMultiple) {
                const currentValues = Array.isArray(value) ? value : [];
                const maxItems = entityConfig?.maxItems;
                // Removing is always allowed; adding stops at the configured cap.
                if (
                    maxItems !== undefined &&
                    !currentValues.includes(selectedValue) &&
                    currentValues.length >= maxItems
                ) {
                    return;
                }
                const updatedValues = currentValues.includes(selectedValue)
                    ? currentValues.filter((v) => v !== selectedValue)
                    : [...currentValues, selectedValue];
                onChange?.(updatedValues);
            } else {
                const newValue = selectedValue === value ? undefined : selectedValue;
                onChange?.(newValue);
                setOpen(false);
            }
        };

        // Handle remove value (for multiple selection)
        const handleRemoveValue = (valueToRemove: string) => {
            if (isMultiple && Array.isArray(value)) {
                const updatedValues = value.filter((v) => v !== valueToRemove);
                onChange?.(updatedValues);
            }
        };

        // Get display text for selected value(s)
        const getDisplayText = () => {
            if (isMultiple) {
                return selectedOptions.length > 0
                    ? tPlural('ui.entitySelect.selectedCount', selectedOptions.length)
                    : placeholder || t('ui.entitySelect.selectItems');
            }
            const selectedOption = selectedOptions.find((opt) => opt.value === value);
            return (
                resolvedSelectionLabel ||
                selectedOption?.label ||
                placeholder ||
                t('ui.entitySelect.selectItem')
            );
        };

        // Combine search results with selected options for display
        const displayOptions = React.useMemo(() => {
            // If there's an active search query, only show search results
            if (searchQuery.trim()) {
                return searchOptions;
            }

            // If no search query, show selected options + search results
            const combined = [...selectedOptions];

            // Add search results that aren't already selected
            for (const searchOption of searchOptions) {
                if (!combined.some((opt) => opt.value === searchOption.value)) {
                    combined.push(searchOption);
                }
            }

            return combined;
        }, [searchOptions, selectedOptions, searchQuery]);

        const noResultsText = noResultsMessage ?? t('ui.entitySelect.noResultsFound');
        const queryLength = searchQuery.trim().length;
        const showMinimumHint =
            showSearchMinimum &&
            entityConfig?.searchMode !== 'client' &&
            queryLength > 0 &&
            queryLength < searchMinimum;

        return (
            <div className={cn('space-y-2', className)}>
                {/* Label */}
                {label && (
                    <Label
                        htmlFor={fieldId}
                        className={cn(
                            'font-medium text-sm leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70',
                            required && 'after:ml-0.5 after:text-destructive after:content-["*"]',
                            hasError && 'text-destructive'
                        )}
                    >
                        {label}
                    </Label>
                )}

                {/* Description */}
                {description && (
                    <p
                        id={descriptionId}
                        className="text-muted-foreground text-sm"
                    >
                        {description}
                    </p>
                )}

                {/* Official shadcn/ui Combobox Pattern */}
                <Popover
                    modal={modalPopover}
                    open={open}
                    onOpenChange={setOpen}
                >
                    <PopoverTrigger asChild>
                        <Button
                            ref={ref}
                            id={fieldId}
                            variant="outline"
                            // biome-ignore lint/a11y/useSemanticElements: combobox role is required for the custom select popover pattern used by Shadcn UI
                            role="combobox"
                            aria-expanded={open}
                            aria-required={required || undefined}
                            aria-describedby={cn(descriptionId, errorId)}
                            aria-label={
                                label
                                    ? undefined
                                    : t('ui.entitySelect.searchPlaceholder', {
                                          entityType:
                                              entityConfig?.entityType?.toLowerCase() || 'elementos'
                                      })
                            }
                            className={cn(
                                'w-full justify-between',
                                !value && 'text-muted-foreground',
                                hasError &&
                                    'border-destructive focus:border-destructive focus:ring-destructive',
                                disabled && 'cursor-not-allowed opacity-50'
                            )}
                            disabled={disabled || loading}
                            {...props}
                        >
                            <span className="truncate">{getDisplayText()}</span>
                            <ChevronsUpDownIcon className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent
                        className="max-h-[300px] w-[--radix-popover-trigger-width] p-0"
                        align="start"
                    >
                        <Command shouldFilter={false}>
                            <CommandInput
                                placeholder={t('ui.entitySelect.searchPlaceholder', {
                                    entityType:
                                        entityConfig?.entityType?.toLowerCase() || 'elementos'
                                })}
                                value={searchQuery}
                                onValueChange={handleQueryChange}
                            />
                            {showMinimumHint && (
                                <p
                                    role="status"
                                    className="px-3 py-2 text-muted-foreground text-xs"
                                >
                                    {t('admin-common.table.searchMinimum', {
                                        minChars: searchMinimum
                                    })}
                                </p>
                            )}
                            <CommandList className={listFooter ? 'max-h-[210px]' : undefined}>
                                {!showMinimumHint && (
                                    <CommandEmpty>
                                        {isSearching ? (
                                            <div className="flex items-center justify-center py-6">
                                                <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                                                {t('ui.entitySelect.searching')}
                                            </div>
                                        ) : (
                                            noResultsText
                                        )}
                                    </CommandEmpty>
                                )}
                                <CommandGroup>
                                    {/* Loading indicator */}
                                    {isSearching && (
                                        <CommandItem disabled>
                                            <div className="flex w-full items-center justify-center py-2">
                                                <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                                                <span className="text-muted-foreground">
                                                    {t('ui.entitySelect.searching')}
                                                </span>
                                            </div>
                                        </CommandItem>
                                    )}

                                    {/* Clear option */}
                                    {!isSearching &&
                                        entityConfig?.clearable &&
                                        !isMultiple &&
                                        value && (
                                            <CommandItem
                                                value="__CLEAR_SELECTION__"
                                                onSelect={handleSelect}
                                            >
                                                <span className="text-muted-foreground">
                                                    {t('ui.entitySelect.clearSelection')}
                                                </span>
                                            </CommandItem>
                                        )}

                                    {/* No results message when search has no results */}
                                    {!showMinimumHint &&
                                        !isSearching &&
                                        searchQuery &&
                                        searchOptions.length === 0 && (
                                            <CommandItem disabled>
                                                <div className="flex w-full items-center justify-center py-2">
                                                    <span className="text-muted-foreground">
                                                        {noResultsText}
                                                    </span>
                                                </div>
                                            </CommandItem>
                                        )}

                                    {/* Options */}
                                    {!isSearching &&
                                        displayOptions.map((option) => (
                                            <CommandItem
                                                key={option.value}
                                                value={option.value}
                                                onSelect={handleSelect}
                                            >
                                                <CheckIcon
                                                    className={cn(
                                                        'mr-2 h-4 w-4',
                                                        (
                                                            isMultiple
                                                                ? values.includes(option.value)
                                                                : value === option.value
                                                        )
                                                            ? 'opacity-100'
                                                            : 'opacity-0'
                                                    )}
                                                />
                                                <span className="min-w-0">
                                                    {option.label}
                                                    {option.context && (
                                                        <span className="block truncate text-muted-foreground text-xs">
                                                            {option.context}
                                                        </span>
                                                    )}
                                                </span>
                                            </CommandItem>
                                        ))}
                                </CommandGroup>
                            </CommandList>
                        </Command>
                        {/* Outside Command: cmdk turns Enter into "pick the option". */}
                        {listFooter}
                    </PopoverContent>
                </Popover>

                {/* Selected badges for multiple selection */}
                {isMultiple && selectedOptions.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                        {selectedOptions
                            .filter((option) => values.includes(option.value))
                            .map((option) => (
                                <div
                                    key={option.value}
                                    className="flex items-center gap-1 rounded bg-secondary px-2 py-1 text-secondary-foreground text-xs"
                                >
                                    <span>{option.label}</span>
                                    <button
                                        type="button"
                                        onClick={() => handleRemoveValue(option.value)}
                                        className="rounded p-0.5 hover:bg-secondary-foreground/20"
                                        disabled={disabled}
                                    >
                                        <CloseIcon className="h-3 w-3" />
                                    </button>
                                </div>
                            ))}
                    </div>
                )}

                {/* Loading indicator */}
                {loading && (
                    <div className="flex items-center justify-center py-2">
                        <LoaderIcon className="h-4 w-4 animate-spin" />
                        <span className="ml-2 text-muted-foreground text-sm">
                            {t('ui.entitySelect.loading')}
                        </span>
                    </div>
                )}

                {/* Error message */}
                {/* Field validation error */}
                {hasError && errorMessage && (
                    <p
                        id={errorId}
                        className="text-destructive text-sm"
                    >
                        {errorMessage}
                    </p>
                )}
            </div>
        );
    }
);

EntitySelectField.displayName = 'EntitySelectField';
