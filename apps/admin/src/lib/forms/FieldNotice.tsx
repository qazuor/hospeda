import type { ReactNode } from 'react';
import { useId } from 'react';

/** Associate an input with its inline error and expose its path to the summary. */
export function FieldNotice({
    name,
    errors,
    children
}: {
    readonly name: string;
    readonly errors: Readonly<Record<string, string>>;
    readonly children: (props: {
        name: string;
        'aria-invalid': boolean;
        'aria-describedby': string | undefined;
    }) => ReactNode;
}) {
    const id = useId();
    const error = errors[name];
    return (
        <>
            {children({
                name,
                'aria-invalid': Boolean(error),
                'aria-describedby': error ? id : undefined
            })}
            {error && (
                <span
                    id={id}
                    aria-hidden="true"
                    className="block text-destructive text-xs"
                >
                    {error}
                </span>
            )}
        </>
    );
}
