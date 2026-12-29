import { EntitlementKeyEnum, isUnlimitedLimit, LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import {
    ExperienceDepartureService,
    ExperienceGuideService,
    getRevalidationService,
    ServiceError,
    type ServiceOutput
} from '@repo/service-core';
import {
    enforceUserGate,
    readEffectiveKeys,
    readEffectiveLimit
} from '../../utils/listing-access/user-gate';
import { apiLogger } from '../../utils/logger';

const key = EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES;
const limitKey = LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES;
const vertical = VerticalEnum.EXPERIENCE;

/** Departure service with the experience effective-set gate. */
export const departureService = new ExperienceDepartureService(
    { logger: apiLogger },
    {
        enforce: ({ userId, count }) =>
            enforceUserGate({
                userId,
                vertical,
                keys: [key],
                limit: count ? async () => ({ key: limitKey, requested: await count() }) : undefined
            }),
        allowance: async ({ userId }) => {
            const [keys, raw] = await Promise.all([
                readEffectiveKeys({ userId, vertical, keys: [key] }),
                readEffectiveLimit({ userId, vertical, key: limitKey })
            ]);
            return {
                enabled: keys[key] === true,
                limit: isUnlimitedLimit({ value: raw }) ? null : raw
            };
        }
    }
);

/** Guide team service: adding or editing a guide needs the departures capability. */
export const guideService = new ExperienceGuideService(
    { logger: apiLogger },
    { enforce: ({ userId }) => enforceUserGate({ userId, vertical, keys: [key] }) }
);

/** Keeps public gate error details intact when adapting service results to HTTP. */
export function departureResult<T>(result: ServiceOutput<T>): T {
    if (result.error)
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    return result.data;
}

/** Schedules edge revalidation after a successful, committed departure write. */
export function departureWriteResult<T>({
    experienceId,
    result
}: {
    readonly experienceId: string;
    readonly result: ServiceOutput<T>;
}): T {
    const data = departureResult(result);
    try {
        // Every locale of the detail page carries the stable experience ID tag.
        getRevalidationService()?.scheduleRevalidation({
            entityType: 'experience',
            id: experienceId
        });
    } catch (error) {
        apiLogger.warn({ error, experienceId }, 'Departure cache revalidation scheduling failed');
    }
    return data;
}
