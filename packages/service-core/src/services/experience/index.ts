/**
 * Experience services barrel export (SPEC-240).
 *
 * Public API surface for the experience service layer:
 * - {@link ExperienceService} — main CRUD + operational-update + search service
 * - {@link ExperienceReviewService} — review create / moderate / list / rating recompute
 * - FAQ helpers — addExperienceFaq / updateExperienceFaq / removeExperienceFaq /
 *   listExperienceFaqs / reorderExperienceFaqs
 * - Media helpers (HOS-372) — addExperienceMedia / removeExperienceMedia /
 *   reorderExperienceMedia / getExperienceMedia / setFeaturedExperienceMedia,
 *   plus the composed-media read attach helpers
 * - Projection utilities — projectExperiencePublic / projectExperienceOwnerAvatar
 * - Permission helpers — granular per-vertical gate wrappers
 * - Certificate helpers (HOS-1057) — issueExperienceCertificate /
 *   listExperienceCertificates / getExperienceCertificate
 * - Types — ExperienceHookState
 */

// Certificate helpers (HOS-1057)
export {
    getExperienceCertificate,
    issueExperienceCertificate,
    listExperienceCertificates
} from './experience.certificate';
// FAQ helpers
export {
    addExperienceFaq,
    listExperienceFaqs,
    removeExperienceFaq,
    reorderExperienceFaqs,
    updateExperienceFaq
} from './experience.faq';
export { listPublicExperienceFaqs } from './experience.faq-public';
// Media helpers (HOS-372); the born-featured cover upload is HOS-803
export {
    addExperienceFeaturedMedia,
    addExperienceMedia,
    getExperienceMedia,
    removeExperienceMedia,
    reorderExperienceMedia,
    setFeaturedExperienceMedia,
    updateExperienceMedia
} from './experience.media';
// Media read/compose attach helpers (HOS-372)
export {
    attachComposedExperienceMedia,
    attachComposedExperienceMediaList
} from './experience.media-read';
// Permission helpers
export {
    checkExperienceCanAdminList,
    checkExperienceCanCreate,
    checkExperienceCanDelete,
    checkExperienceCanEditAll,
    checkExperienceCanEditFaqs,
    checkExperienceCanEditMedia,
    checkExperienceCanEditOwn,
    checkExperienceCanHardDelete,
    checkExperienceCanModerateReview,
    checkExperienceCanRestore,
    checkExperienceCanView,
    checkExperienceCanViewEntity
} from './experience.permissions';
// Projection utilities
export {
    projectExperienceOwnerAvatar,
    projectExperienceOwnerAvatarList,
    projectExperiencePublic,
    projectExperiencePublicList
} from './experience.projections';
// Main service
export { getExperiencePublicFilterOptions } from './experience.public-filter-options';
// Review service
export {
    type ExperienceReviewModerateInput,
    ExperienceReviewService
} from './experience.review.service';
export { ExperienceService } from './experience.service';

// Types
export type { ExperienceHookState } from './experience.types';
export * from './experience-departure.service';
export * from './experience-guide.service';
