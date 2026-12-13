import type { z } from 'zod';
import { IntegrationUserDataSchema } from './user-created.data.schema.js';

/** `data` of `user.updated`: emitted only when one of its personal fields changes. */
export const UserUpdatedDataSchema = IntegrationUserDataSchema;

/** `data` of `user.updated`. */
export type UserUpdatedData = z.infer<typeof UserUpdatedDataSchema>;
