import * as React from 'react';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { adminLogger } from '@/utils/logger';
import type { SelectOption } from '../types/field-config.types';

/** Input of {@link useSelectedOptions}. */
interface UseSelectedOptionsInput {
    /** The selected ids of the field. */
    readonly values: readonly string[];
    /** Reads the options of some ids. It rejects when they cannot be read. */
    readonly loadByIdsFn: ((ids: string[]) => Promise<SelectOption[]>) | undefined;
    /** Options already listed, used before asking for them again. */
    readonly allOptions: readonly SelectOption[];
    /** Options of the latest search, used the same way. */
    readonly searchOptions: readonly SelectOption[];
}

/** What {@link useSelectedOptions} knows about the selection. */
interface UseSelectedOptionsResult {
    /** The options of the selection that could be named. */
    readonly selectedOptions: SelectOption[];
    /** Selected ids that were read fine and do not exist (or cannot be seen). */
    readonly missingCount: number;
    /** The names of the current selection could not be read. */
    readonly loadFailed: boolean;
    /** Asks for the names again. */
    readonly retryLoad: () => void;
}

/**
 * Names the current selection of an entity select. Each selection is asked for once: a failure
 * is remembered until {@link UseSelectedOptionsResult.retryLoad} is called. The selected ids
 * are never touched.
 */
export function useSelectedOptions({
    values,
    loadByIdsFn,
    allOptions,
    searchOptions
}: UseSelectedOptionsInput): UseSelectedOptionsResult {
    const { addToast } = useToast();
    const { t } = useTranslations();
    const [selectedOptions, setSelectedOptions] = React.useState<SelectOption[]>([]);
    const [failedKey, setFailedKey] = React.useState<string | null>(null);
    const [readKey, setReadKey] = React.useState<string | null>(null);
    /** Selection already attempted, successfully or not. */
    const attemptedKeyRef = React.useRef('');
    const pendingKeyRef = React.useRef<string | null>(null);
    const currentKeyRef = React.useRef('');
    const loadByIdsFnRef = React.useRef(loadByIdsFn);

    React.useEffect(() => {
        loadByIdsFnRef.current = loadByIdsFn;
    }, [loadByIdsFn]);

    // A sorted copy: a stable key that never mutates the caller's array.
    const valuesKey = [...values].sort().join(',');

    React.useEffect(() => {
        currentKeyRef.current = valuesKey;
        const attempted = attemptedKeyRef.current === valuesKey;
        // A failed selection may still be named by options listed afterwards.
        if (attempted && failedKey !== valuesKey) return;

        if (values.length === 0) {
            setSelectedOptions([]);
            attemptedKeyRef.current = '';
            return;
        }

        const available = [...allOptions, ...searchOptions];
        const found = values
            .map((value) => available.find((option) => option.value === value))
            .filter((option): option is SelectOption => option !== undefined);
        if (found.length === values.length) {
            setSelectedOptions(found);
            setFailedKey(null);
            setReadKey(valuesKey);
            attemptedKeyRef.current = valuesKey;
            return;
        }

        const load = loadByIdsFnRef.current;
        if (attempted || pendingKeyRef.current === valuesKey || !load) return;
        pendingKeyRef.current = valuesKey;

        const readSelection = async () => {
            try {
                const options = await load([...values]);
                if (currentKeyRef.current !== valuesKey) return;
                setSelectedOptions(options);
                setFailedKey(null);
                setReadKey(valuesKey);
                attemptedKeyRef.current = valuesKey;
            } catch (error) {
                if (currentKeyRef.current !== valuesKey) return;
                adminLogger.error('Failed to load the selected entities', error);
                attemptedKeyRef.current = valuesKey;
                setFailedKey(valuesKey);
                addToast({
                    title: t('ui.entitySelect.errors.loadingSelection'),
                    message: t('admin-common.entityRef.selection.loadError'),
                    variant: 'error'
                });
            } finally {
                if (pendingKeyRef.current === valuesKey) pendingKeyRef.current = null;
            }
        };
        void readSelection();
    }, [values, valuesKey, failedKey, allOptions, searchOptions, addToast, t]);

    const retryLoad = React.useCallback(() => {
        attemptedKeyRef.current = '';
        setFailedKey(null);
    }, []);

    const isNamed = (value: string) =>
        [selectedOptions, allOptions, searchOptions].some((options) =>
            options.some((option) => option.value === value)
        );
    const missingCount =
        readKey === valuesKey ? values.filter((value) => !isNamed(value)).length : 0;

    return {
        selectedOptions,
        missingCount,
        loadFailed: values.length > 0 && failedKey === valuesKey,
        retryLoad
    };
}
