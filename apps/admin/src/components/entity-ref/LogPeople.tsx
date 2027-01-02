import { createContext, type ReactNode, useContext } from 'react';
import { z } from 'zod';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { EntityRef } from './EntityRef';

const People = createContext<ReturnType<typeof useEntityRefs> | null>(null);
const uuid = z.uuid();

/** Resolves all the account identities that aren't already named in a log page. */
export function LogPeople({
    ids,
    children
}: {
    readonly ids: readonly (string | null | undefined)[];
    readonly children: ReactNode;
}) {
    const people = useEntityRefs({
        refs: ids.flatMap((id) => (id && uuid.safeParse(id).success ? [{ type: 'user', id }] : []))
    });
    return <People.Provider value={people}>{children}</People.Provider>;
}

/** Renders a person in a log without showing the stored account identifier. */
export function LogPerson({
    id,
    name,
    email
}: {
    readonly id?: string | null;
    readonly name?: string | null;
    readonly email?: string | null;
}) {
    const { t } = useTranslations();
    const people = useContext(People);
    if (!id || !uuid.safeParse(id).success) return t('admin-common.states.noData');
    const label = name || email;
    if (label)
        return (
            <EntityRef
                entity={{
                    type: 'user',
                    id,
                    status: 'ok',
                    name: label,
                    context: email && email !== label ? [{ kind: 'text', value: email }] : []
                }}
            />
        );
    if (people?.loadError) return <EntityRef loadError={people.loadError} />;
    const person = people?.refFor({ type: 'user', id });
    if (person) return <EntityRef entity={person} />;
    return t(people ? 'admin-common.listStates.loading' : 'admin-common.states.noData');
}
