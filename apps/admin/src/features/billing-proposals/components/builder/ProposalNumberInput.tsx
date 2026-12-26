import { Input } from '@/components/ui/input';
import {
    isProposalNumberValid,
    type ProposalNumber,
    proposalNumberFromText,
    proposalNumberText
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { useTranslations } from '@/hooks/use-translations';

/** Controlled numeric editor: pending text lives in the form, including invalid edits. */
export function ProposalNumberInput({
    id,
    value,
    onChange,
    min = 0,
    max,
    nullable = false,
    disabled,
    label,
    invalid = false,
    onFocus
}: {
    readonly id: string;
    readonly value: ProposalNumber | null;
    readonly onChange: (value: ProposalNumber | null) => void;
    readonly min?: number;
    readonly max?: number;
    readonly nullable?: boolean;
    readonly disabled?: boolean;
    readonly label?: string;
    readonly invalid?: boolean;
    readonly onFocus?: () => void;
}) {
    const { t } = useTranslations();
    const text = proposalNumberText(value);
    const valid = isProposalNumberValid({ value, min, max, nullable });
    const error = valid
        ? undefined
        : max === undefined
          ? t('admin-commercial-proposals.builder.validation.numberMinimum', { min })
          : t('admin-commercial-proposals.builder.validation.number', { min, max });
    return (
        <div className="space-y-1">
            <Input
                id={id}
                type="number"
                min={min}
                max={max ?? Number.MAX_SAFE_INTEGER}
                step={1}
                required={!nullable}
                value={text}
                disabled={disabled}
                onFocus={onFocus}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                aria-label={label}
                aria-invalid={invalid || !valid}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) =>
                    onChange(proposalNumberFromText({ text: event.target.value, min, max }))
                }
            />
            {error ? (
                <p
                    id={`${id}-error`}
                    className="text-destructive text-sm"
                >
                    {error}
                </p>
            ) : null}
        </div>
    );
}
