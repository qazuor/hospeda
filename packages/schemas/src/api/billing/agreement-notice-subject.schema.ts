import { z } from 'zod';

/** One complement of a line, as the customer-facing mails name it (D39). */
export const AgreementNoticeComplementSchema = z.strictObject({
    /** Add-on slug: the key of its localized name. */
    slug: z.string().trim().min(1),
    /** Add-on name: the fallback when no translation exists. */
    name: z.string().trim().min(1),
    quantity: z.number().int().min(1)
});

/** A complement of one agreement line. */
export type AgreementNoticeComplement = z.infer<typeof AgreementNoticeComplementSchema>;

/**
 * Shared agreement subject carried by billing notices whose payer has no plan or vertical.
 *
 * The renderers that consume this subject also require a `locale` (`es`, `en` or `pt`) and,
 * per template, extra fields (`subscriptionId`, dates, `paymentMethod`, ...). A producer that
 * only fills this schema must add those fields too, or the row fails at render time. The
 * `tradeName` collapses runs of whitespace (a line break in a name must never reach a mail
 * subject); `agreement.items` (the free items, D40) and each line's `complements` are optional:
 * only the confirmation prints the free items, while the confirmation and the manual installment
 * mails print the complements.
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
                    planName: z.string().trim().min(1),
                    complements: z.array(AgreementNoticeComplementSchema).optional()
                })
            )
            .min(1),
        items: z.array(z.string()).optional()
    }),
    /**
     * The customer never activated the account: the mail offers no way into My account
     * (AC-18.10). Absent in rows enqueued before the field existed, which read as `false`.
     */
    accountUnclaimed: z.boolean().default(false)
});

/** Agreement subject shared by billing notice payloads. */
export type AgreementNoticeSubject = z.infer<typeof AgreementNoticeSubjectSchema>;
