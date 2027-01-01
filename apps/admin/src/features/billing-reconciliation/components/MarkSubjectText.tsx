/**
 * @file MarkSubjectText.tsx
 * What a confirmation says about the reconciliation mark it acts on: whose it is.
 */

import type { ReconciliationMarkListResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';

type Subject = z.infer<typeof ReconciliationMarkListResponseSchema>['items'][number]['subject'];

/**
 * Names the subscription or add-on of a mark inside the text of a confirmation, with no link and
 * no id.
 *
 * @param props - The subject of the mark.
 */
export function MarkSubjectText({ subject }: { readonly subject: Subject }) {
    const { t } = useTranslations();
    return (
        <span
            className="mt-2 block"
            data-testid="reconciliation-mark-subject-text"
        >
            {t(`admin-billing.reconciliationMarks.subjectKinds.${subject.kind}`)}:{' '}
            <EntityRefText entity={subject.ref} />
        </span>
    );
}
