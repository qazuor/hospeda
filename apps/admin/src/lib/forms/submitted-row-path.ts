/** Map array indices in the submitted payload back to the draft, which can contain unsent rows. */
export function submittedRowPath({
    path,
    rows
}: {
    readonly path: string;
    readonly rows: Readonly<Record<string, readonly boolean[]>>;
}): string {
    const match = /^([^.[\]]+)(?:\[(\d+)\]|\.(\d+))(.*)$/.exec(path);
    if (!match) return path;
    const [, field, bracket, dot, suffix] = match;
    const included = rows[field];
    if (!included) return path;
    const index = included.flatMap((sent, index) => (sent ? [index] : []))[Number(bracket ?? dot)];
    return index === undefined ? path : `${field}[${index}]${suffix}`;
}
