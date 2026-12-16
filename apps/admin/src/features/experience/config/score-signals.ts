import type { SignalConfig } from '@/components/quality-score/types';

const DESCRIPTION_TARGET = 150;

function isFilled(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
}

function presence(present: boolean) {
    return { status: present ? ('done' as const) : ('pending' as const) };
}

/** Completeness signals for an experience's description and practical details. */
export const experienceSignals: readonly SignalConfig<Record<string, unknown>>[] = [
    {
        id: 'description',
        labelKey: 'admin-entities.qualityScore.signals.description.label',
        weight: 25,
        sectionId: 'listing-identity',
        check: ({ description }) => {
            const length = typeof description === 'string' ? description.trim().length : 0;
            if (length >= DESCRIPTION_TARGET) return { status: 'done' };
            return {
                status: 'pending',
                progress: length / DESCRIPTION_TARGET,
                hint: {
                    key: 'admin-entities.qualityScore.signals.description.hint',
                    params: { current: length, target: DESCRIPTION_TARGET }
                }
            };
        }
    },
    {
        id: 'summary',
        labelKey: 'admin-entities.qualityScore.signals.summary.label',
        weight: 10,
        sectionId: 'listing-identity',
        check: ({ summary }) => presence(isFilled(summary))
    },
    {
        id: 'experience-type',
        labelKey: 'admin-pages.experienceQualityScore.type',
        weight: 10,
        sectionId: 'experience-specific',
        check: ({ type }) => presence(isFilled(type))
    },
    {
        id: 'price',
        labelKey: 'admin-pages.experienceQualityScore.price',
        weight: 20,
        sectionId: 'experience-specific',
        check: ({ isPriceOnRequest, priceFrom, priceUnit }) =>
            presence(
                isPriceOnRequest === true ||
                    (typeof priceFrom === 'number' &&
                        Number.isInteger(priceFrom) &&
                        priceFrom >= 0 &&
                        isFilled(priceUnit))
            )
    },
    {
        id: 'meeting-point',
        labelKey: 'admin-pages.experienceQualityScore.meetingPoint',
        weight: 20,
        sectionId: 'experience-meeting-point',
        check: ({ meetingPoint }) => presence(isFilled(meetingPoint))
    },
    {
        id: 'duration',
        labelKey: 'admin-pages.experienceQualityScore.duration',
        weight: 15,
        sectionId: 'experience-practical-details',
        check: ({ durationMinutes }) =>
            presence(
                typeof durationMinutes === 'number' &&
                    Number.isInteger(durationMinutes) &&
                    durationMinutes > 0
            )
    }
];
