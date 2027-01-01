import { useTranslations } from '@/hooks/use-translations';

/** Selects one of the supplied filter values, with an optional unfiltered choice. */
export function Filter<T extends string>({
    label,
    value,
    options,
    onChange,
    required = false
}: {
    readonly label: string;
    readonly value: T | undefined;
    readonly options: readonly { readonly value: T; readonly label: string }[];
    readonly onChange: (value: T | undefined) => void;
    readonly required?: boolean;
}) {
    const { t } = useTranslations();
    return (
        <label className="grid gap-1">
            {label}
            <select
                className="rounded border bg-background px-3 py-2"
                value={value ?? ''}
                onChange={(event) =>
                    onChange(options.find((option) => option.value === event.target.value)?.value)
                }
            >
                {!required && <option value="">{t('admin-billing.insights.any')}</option>}
                {options.map((option) => (
                    <option
                        key={option.value}
                        value={option.value}
                    >
                        {option.label}
                    </option>
                ))}
            </select>
        </label>
    );
}
