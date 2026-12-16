import { z } from 'zod';
import { SlugRedirectEntityTypeEnum } from './slug-redirect-entity-type.enum.js';

/**
 * Slug redirect entity type enum schema for validation (HOS-3080).
 */
export const SlugRedirectEntityTypeEnumSchema = z.nativeEnum(SlugRedirectEntityTypeEnum, {
    error: () => ({ message: 'zodError.enums.slugRedirectEntityType.invalid' })
});
export type SlugRedirectEntityTypeSchema = z.infer<typeof SlugRedirectEntityTypeEnumSchema>;
