import { z } from 'zod';

/**
 * Shared agreement subject carried by billing notices whose payer has no plan or vertical.
 *
 * The renderers that consume this subject also require a `locale` (`es`, `en` or `pt`) and,
 * per template, extra fields (`subscriptionId`, dates, `paymentMethod`, ...). A producer that
 * only fills this schema must add those fields too, or the row fails at render time. The
 * `tradeName` collapses runs of whitespace (a line break in a name must never reach a mail
 * subject); `agreement.items` (the free items, D40) is optional because only the manual
 * installment mails carry it.
 */
export const AgreementNoticeSubjectSchema = z.strictObject({
    agreement: z.strictObject({
        tradeName: z
            .string()
            .trim()
            .min(1)
            .transform((value) => value.replace(/\s+/g, ' ')),
        lines: z
            .array(
                z.object({
                    vertical: z.string().trim().min(1),
                    planName: z.string().trim().min(1)
                })
            )
            .min(1),
        items: z.array(z.string()).optional()
    }),
    accountUnclaimed: z.boolean()
});

/** Agreement subject shared by billing notice payloads. */
export type AgreementNoticeSubject = z.infer<typeof AgreementNoticeSubjectSchema>;
