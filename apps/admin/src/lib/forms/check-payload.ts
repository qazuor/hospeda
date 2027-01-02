import type { RefinementCtx, ZodType } from 'zod';
import { validateFormWithZod } from '@/lib/validation/validate-form';

/**
 * A `superRefine` that reports the issues a request schema finds in an already built
 * body, without taking that schema's output: what is sent stays exactly what was built.
 * `message` replaces the schema's own text, for a screen that words every refusal itself.
 *
 * @example
 * ```ts
 * z.object(fields).transform(buildBody).superRefine(checkPayload({ schema, t }));
 * ```
 */
export function checkPayload({
    schema,
    t,
    message
}: {
    readonly schema: ZodType;
    readonly t: (key: string, params?: Record<string, unknown>) => string;
    readonly message?: string;
}) {
    return (payload: object, ctx: RefinementCtx) => {
        const errors = validateFormWithZod({ schema, data: payload as Record<string, unknown>, t });
        for (const [path, text] of Object.entries(errors)) {
            ctx.addIssue({
                code: 'custom',
                message: message ?? text,
                path: path === '_form' ? [] : path.split('.'),
                input: payload
            });
        }
    };
}
