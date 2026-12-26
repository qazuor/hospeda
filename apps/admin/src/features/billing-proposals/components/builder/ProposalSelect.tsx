import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';

/** Shared accessible catalog selector using the admin Select primitive. */
export function ProposalSelect({
    id,
    label,
    placeholder,
    value,
    options,
    onChange,
    invalid
}: {
    readonly id?: string;
    readonly label: string;
    readonly placeholder: string;
    readonly value: string;
    readonly options: readonly {
        readonly value: string;
        readonly label: string;
        readonly disabled?: boolean;
    }[];
    readonly onChange: (value: string) => void;
    readonly invalid?: boolean;
}) {
    return (
        <Select
            value={value}
            onValueChange={onChange}
        >
            <SelectTrigger
                id={id}
                aria-label={label}
                aria-invalid={invalid}
            >
                <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
                {options.map((option) => (
                    <SelectItem
                        key={option.value}
                        value={option.value}
                        disabled={option.disabled}
                    >
                        {option.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
