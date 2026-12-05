import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/**
 * `data` of the user events (contract v1, event 1). `user.created` and
 * `user.updated` carry the same shape; `subject.vertical` is null.
 */
export const IntegrationUserDataSchema = z
    .object({
        userId: IntegrationIdSchema,
        email: z.string().min(1),
        displayName: z.string().nullable(),
        firstName: z.string().nullable(),
        lastName: z.string().nullable(),
        phones: z
            .object({
                mobile: z.string().nullable(),
                whatsapp: z.string().nullable(),
                work: z.string().nullable(),
                home: z.string().nullable()
            })
            .strict(),
        city: z.string().nullable(),
        region: z.string().nullable(),
        createdAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `user.created`. */
export const UserCreatedDataSchema = IntegrationUserDataSchema;

/** `data` of `user.created`. */
export type UserCreatedData = z.infer<typeof UserCreatedDataSchema>;
