import type { useTranslations } from '@/hooks/use-translations';
import { entityRefTitle } from './entity-ref-text';

/** Whose subscription it is, as its read answers it. */
interface SubscriptionSubject {
    readonly id: string;
    readonly displayName?: string;
    readonly email?: string;
    readonly deleted?: boolean;
}

/**
 * Who a subscription act is about, always in words: the name, the email of a person without
 * one, or why neither is known. Never an id.
 */
export function subscriptionSubjectName({
    subject,
    t
}: {
    readonly subject: SubscriptionSubject | undefined;
    readonly t: ReturnType<typeof useTranslations>['t'];
}): string {
    if (!subject) return t('admin-common.entityRef.types.user.missing');
    return entityRefTitle({
        entity: {
            type: 'user',
            id: subject.id,
            status: subject.deleted ? 'deleted' : 'ok',
            name: subject.displayName || subject.email || null,
            context: []
        },
        t
    });
}
