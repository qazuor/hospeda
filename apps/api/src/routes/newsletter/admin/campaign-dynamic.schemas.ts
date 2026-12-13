import { CampaignResolutionReportSchema } from '@repo/schemas';
import { z } from '../../../utils/zod';

/** Public per-block diagnostics returned to newsletter administrators. */
export { CampaignResolutionReportSchema };

/** Dry-run content and report; no snapshot is persisted. */
export const CampaignResolvePreviewSchema = z.object({
    html: z.string(),
    segments: z.array(z.string()).optional(),
    report: CampaignResolutionReportSchema,
    /** Selected item ids per block; the admin sends them back as `previewSelection`. */
    blocks: z.array(z.object({ blockKey: z.string(), itemIds: z.array(z.string()) }))
});
