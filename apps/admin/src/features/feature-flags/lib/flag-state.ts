import { type FeatureFlagAdmin, getFeatureFlagDefinition } from '@repo/schemas';
import { z } from 'zod';

/** What the operator reads about a flag: cut, on for everybody, on for some, off. */
export type FlagState = 'cut' | 'on' | 'some' | 'off';

type FlagStateInput = Pick<
    FeatureFlagAdmin,
    'key' | 'isActive' | 'enabled' | 'forceOnUserIds' | 'forceOffUserIds' | 'enabledForRoles'
>;

/**
 * How many people and roles a flag treats apart from everybody else. A global flag treats
 * nobody apart: the API ignores the exceptions its row may have.
 */
export function countFlagExceptions({
    flag
}: {
    readonly flag: Omit<FlagStateInput, 'isActive' | 'enabled'>;
}): { readonly users: number; readonly roles: number } {
    if (getFeatureFlagDefinition({ key: flag.key })?.scope === 'global') {
        return { users: 0, roles: 0 };
    }
    return {
        users: new Set([...flag.forceOnUserIds, ...flag.forceOffUserIds]).size,
        roles: flag.enabledForRoles.length
    };
}

/** Tells the state of a flag. Cutting it wins over everything else. */
export function getFlagState({ flag }: { readonly flag: FlagStateInput }): FlagState {
    if (!flag.isActive) return 'cut';
    if (flag.enabled) return 'on';
    const { users, roles } = countFlagExceptions({ flag });
    return users + roles > 0 ? 'some' : 'off';
}

/**
 * States the list can be filtered by. The API does not filter by exceptions, so a flag
 * that is on for some and one that is off share the `OFF` option.
 */
export const FlagStateFilterSchema = z.enum(['CUT', 'ON', 'OFF']);

/** One option of the state filter. */
export type FlagStateFilter = z.infer<typeof FlagStateFilterSchema>;

/** The API filters behind each option of the state filter. */
export const FLAG_STATE_QUERY: Readonly<Record<FlagStateFilter, Readonly<Record<string, string>>>> =
    {
        CUT: { isActive: 'false' },
        ON: { isActive: 'true', enabled: 'true' },
        OFF: { isActive: 'true', enabled: 'false' }
    };
