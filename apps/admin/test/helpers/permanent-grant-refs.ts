import { type EntityRef, VerticalEnum } from '@repo/schemas';

/** The person a permanent grant is about, as the server names them. */
export const BENEFICIARY_REF: Extract<EntityRef, { status: 'ok' }> = {
    type: 'user',
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Ana Pérez',
    context: [{ kind: 'text', value: 'ana@example.test' }],
    status: 'ok'
};

/** The plan a permanent grant gives, as the server names it. */
export const GRANT_PLAN_REF: Extract<EntityRef, { status: 'ok' }> = {
    type: 'plan',
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Profesional',
    context: [{ kind: 'vertical', value: VerticalEnum.ACCOMMODATION }],
    status: 'ok'
};
