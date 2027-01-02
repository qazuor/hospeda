import { LoaderIcon } from '@repo/icons';
import { useQuery } from '@tanstack/react-query';
import type { FC } from 'react';
/**
 * Generic API Select Component
 *
 * A reusable select component that fetches options from an API endpoint
 * and provides a consistent interface for selection.
 */
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';
import { fetchApi } from '../../lib/api/client';

/**
 * Generic option type for API responses
 */
export type ApiSelectOption = {
    id: string;
    name: string;
    [key: string]: unknown; // Allow additional properties
};

/**
 * Props for the ApiSelect component
 */
type ApiSelectProps = {
    /** API endpoint to fetch options from */
    endpoint: string;
    /** Query key for TanStack Query caching */
    queryKey: string[];
    /** Current selected value */
    value?: string;
    /** Callback when selection changes */
    onValueChange: (value: string) => void;
    /** Placeholder text */
    placeholder?: string;
    /** Label for the select */
    label?: string;
    /** Whether the select is disabled */
    disabled?: boolean;
    /** Whether the select is required */
    required?: boolean;
    /** Custom CSS classes */
    className?: string;
    /** Custom error message */
    error?: string;
    /** Form path of the control, so a blocked save can name and focus it. */
    name?: string;
    'aria-label'?: string;
    /** Maximum number of items to fetch (default: 1000) */
    limit?: number;
    /**
     * Query string parameter name used for the page-size limit.
     * Defaults to `'limit'` for back-compat with the retired qzpay-hono billing routes (HOS-1416).
     * Admin tier routes reject `limit` and require `'pageSize'`.
     */
    paramName?: string;
    /** Transform function for API response */
    transformResponse?: (data: unknown) => ApiSelectOption[];
    /** Custom function to get option label */
    getOptionLabel?: (option: ApiSelectOption) => string;
    /** Custom function to get option value */
    getOptionValue?: (option: ApiSelectOption) => string;
};

/**
 * Default transform function for API responses
 */
const defaultTransformResponse = (data: unknown): ApiSelectOption[] => {
    if (Array.isArray(data)) {
        return data.map((item: Record<string, unknown>) => ({
            id: String(item.id || ''),
            name: String(item.name || item.title || item.displayName || ''),
            ...item
        }));
    }

    // If data is wrapped in a data property
    if (data && typeof data === 'object' && 'data' in data) {
        return defaultTransformResponse((data as Record<string, unknown>).data);
    }

    return [];
};

/**
 * Generic API Select Component
 *
 * Fetches options from an API endpoint and renders them in a select dropdown.
 * Highly configurable and reusable across different entities.
 */
export const ApiSelect: FC<ApiSelectProps> = ({
    endpoint,
    queryKey,
    value,
    onValueChange,
    placeholder = 'Select an option...',
    label,
    disabled = false,
    required = false,
    className = '',
    error,
    name,
    'aria-label': ariaLabel,
    limit = 100,
    paramName = 'limit',
    transformResponse = defaultTransformResponse,
    getOptionLabel = (option) => option.name,
    getOptionValue = (option) => option.id
}) => {
    const { t } = useTranslations();
    const {
        data: options = [],
        isLoading,
        isError,
        error: queryError
    } = useQuery<ApiSelectOption[]>({
        queryKey: [...queryKey, paramName, limit],
        queryFn: async (): Promise<ApiSelectOption[]> => {
            // Append limit/pageSize parameter to fetch options (param name depends on route convention).
            const separator = endpoint.includes('?') ? '&' : '?';
            const endpointWithLimit = `${endpoint}${separator}${paramName}=${limit}`;

            const { data } = await fetchApi<unknown>({
                path: endpointWithLimit,
                method: 'GET'
            });

            return transformResponse(data);
        },
        staleTime: 5 * 60 * 1000, // 5 minutes
        gcTime: 10 * 60 * 1000 // 10 minutes
    });

    const selectId = `${queryKey.join('-')}-select`;
    const hasError = error || isError;
    const errorMessage =
        error ||
        (queryError
            ? describeError({
                  error: queryError,
                  t,
                  fallback: t('ui.entitySelect.errors.loadingOptions')
              })
            : '');

    return (
        <div className="space-y-1">
            {label && (
                <label
                    htmlFor={selectId}
                    className="block font-medium text-foreground text-sm"
                >
                    {label}
                    {required && <span className="ml-1 text-destructive">*</span>}
                </label>
            )}

            <div className="relative">
                <select
                    id={selectId}
                    name={name}
                    aria-label={ariaLabel}
                    aria-invalid={name ? Boolean(error) : undefined}
                    aria-describedby={name && error ? `${selectId}-error` : undefined}
                    value={value || ''}
                    onChange={(e) => onValueChange(e.target.value)}
                    disabled={disabled || isLoading}
                    required={required}
                    className={`w-full rounded-md border bg-background px-3 py-2 shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground ${hasError ? 'border-destructive/30 focus:border-destructive focus:ring-destructive' : 'border-border focus:border-primary focus:ring-primary'} ${className}`}
                >
                    <option value="">{isLoading ? 'Loading...' : placeholder}</option>

                    {options.map((option) => (
                        <option
                            key={getOptionValue(option)}
                            value={getOptionValue(option)}
                        >
                            {getOptionLabel(option)}
                        </option>
                    ))}

                    {options.length === 0 && !isLoading && !isError && (
                        <option
                            value=""
                            disabled
                        >
                            No options available
                        </option>
                    )}
                </select>

                {isLoading && (
                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3">
                        <LoaderIcon className="h-4 w-4 animate-spin text-muted-foreground" />
                    </div>
                )}
            </div>

            {hasError && (
                <p
                    id={`${selectId}-error`}
                    className="text-destructive text-sm"
                >
                    {errorMessage}
                </p>
            )}
        </div>
    );
};
