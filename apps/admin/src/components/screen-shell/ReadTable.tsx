import type { ReactNode } from 'react';

/** Displays a small read-only table with consistent headings and horizontal overflow. */
export function ReadTable({
    columns,
    children,
    busy = false
}: {
    readonly columns: readonly string[];
    readonly children: ReactNode;
    readonly busy?: boolean;
}) {
    return (
        <div
            className="overflow-x-auto rounded-lg border"
            aria-busy={busy}
        >
            <table className="w-full text-left text-sm">
                <thead className="bg-muted">
                    <tr>
                        {columns.map((column) => (
                            <th
                                scope="col"
                                className="p-3"
                                key={column}
                            >
                                {column}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className="[&_td]:p-3 [&_tr]:border-t">{children}</tbody>
            </table>
        </div>
    );
}
