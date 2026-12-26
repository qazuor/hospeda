import type { TranslationKey } from '@repo/i18n';
import { VerticalEnum } from '@repo/schemas';

/** Localized labels shared by cards, selectors and complement scope descriptions. */
export const PROPOSAL_VERTICAL_KEYS = {
    [VerticalEnum.PARTNER]: 'admin-commercial-proposals.builder.verticals.partner',
    [VerticalEnum.TOURIST]: 'admin-commercial-proposals.builder.verticals.tourist',
    [VerticalEnum.ACCOMMODATION]: 'admin-commercial-proposals.builder.verticals.accommodation',
    [VerticalEnum.VENUE]: 'admin-commercial-proposals.builder.verticals.venue',
    [VerticalEnum.EXPERIENCE]: 'admin-commercial-proposals.builder.verticals.experience'
} as const satisfies Record<VerticalEnum, TranslationKey>;
