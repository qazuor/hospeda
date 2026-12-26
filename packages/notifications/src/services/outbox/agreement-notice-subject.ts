import { z } from 'zod';

/** Shared agreement subject carried by billing notices whose payer has no plan or vertical. */
export const AgreementNoticeSubjectSchema = z.strictObject({
    agreement: z.strictObject({
        tradeName: z.string().trim().min(1),
        lines: z
            .array(
                z.strictObject({
                    vertical: z.string().trim().min(1),
                    planName: z.string().trim().min(1)
                })
            )
            .min(1)
    }),
    accountUnclaimed: z.boolean()
});

/** Agreement subject shared by billing notice payloads. */
export type AgreementNoticeSubject = z.infer<typeof AgreementNoticeSubjectSchema>;
