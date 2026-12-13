import { CampaignResolutionReportSchema as SharedReportSchema } from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    CampaignResolutionReportSchema,
    CampaignResolvePreviewSchema
} from '../../../src/routes/newsletter/admin/campaign-dynamic.schemas';

it('uses the shared resolver report in F1 campaign responses', () => {
    expect(CampaignResolutionReportSchema).toBe(SharedReportSchema);
    expect(CampaignResolvePreviewSchema.shape.report).toBe(SharedReportSchema);
});
