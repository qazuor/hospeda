import type { ReactNode } from 'react';
import { Label } from '@/components/ui/label';

/** Props of {@link FieldRow}. */
export interface FieldRowProps {
    /** The id of the control. The ones of the hint and the error start with it. */
    readonly id: string;
    readonly label: string;
    readonly hint?: ReactNode;
    readonly error?: string;
    readonly className?: string;
    /** Draws the control with the attributes that tie it to its label, hint and error. */
    readonly children: (control: {
        readonly id: string;
        readonly 'aria-invalid': boolean;
        readonly 'aria-describedby': string | undefined;
    }) => ReactNode;
}

/** A label, its control and what is wrong with it. */
export function FieldRow({ id, label, hint, error, className, children }: FieldRowProps) {
    const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
    return (
        <div className={className ?? 'space-y-1'}>
            <Label htmlFor={id}>{label}</Label>
            {children({
                id,
                'aria-invalid': error !== undefined,
                'aria-describedby': described || undefined
            })}
            {hint ? (
                <p
                    id={`${id}-hint`}
                    className="text-muted-foreground text-xs"
                >
                    {hint}
                </p>
            ) : null}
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
