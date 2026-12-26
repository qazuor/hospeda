/**
 * HOS-3370: the account-claim payloads grow backwards-compatible fields.
 *
 * `account.claim-invite` gains an optional `agreementActive` and `account.claim-operator` a
 * new `REJECTED_WITH_AGREEMENT` kind. A row enqueued before this change (without the new
 * fields, or with the old kinds) must still parse and render.
 *
 * @module test/services/outbox/account-claim-renderers
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAccountClaimRenderers } from '../../../src/services/outbox/account-claim-renderers.js';
import { row } from './outbox-batch.harness.js';

const renderers = createAccountClaimRenderers({
    siteUrl: 'https://hospeda.test',
    resolveCopy: (input) => {
        const heading = `heading:${input.mail}`;
        return {
            subject: `subject:${input.mail}`,
            preview: heading,
            heading,
            paragraphs: [],
            cta: 'cta',
            reject: input.mail === 'INVITE' ? 'reject' : null
        };
    },
    claimTokenOf: ({ inviteId }) => `token-${inviteId}`
});

const inviteRenderer = renderers['account.claim-invite'];
const operatorRenderer = renderers['account.claim-operator'];

describe('account claim renderers stay backwards-compatible (HOS-3370)', () => {
    it('parses an old invite payload without the new agreementActive field', async () => {
        const rendered = await inviteRenderer({
            row: row({
                template: 'account.claim-invite',
                payload: {
                    locale: 'es',
                    inviteId: crypto.randomUUID(),
                    name: null,
                    expiresAt: '2027-01-14T12:00:00.000Z',
                    listingNames: [],
                    reminder: false
                }
            })
        });

        expect(rendered.subject).toBe('subject:INVITE');
        expect(renderToStaticMarkup(rendered.react)).toContain('heading:INVITE');
    });

    it('parses an invite payload with agreementActive', async () => {
        const rendered = await inviteRenderer({
            row: row({
                template: 'account.claim-invite',
                payload: {
                    locale: 'es',
                    inviteId: crypto.randomUUID(),
                    name: null,
                    expiresAt: '2027-01-14T12:00:00.000Z',
                    listingNames: [],
                    reminder: false,
                    agreementActive: true
                }
            })
        });

        expect(rendered.subject).toBe('subject:INVITE');
    });

    it('parses an operator payload with the old PUBLISH_FAILED kind', async () => {
        const rendered = await operatorRenderer({
            row: row({
                template: 'account.claim-operator',
                payload: {
                    locale: 'es',
                    kind: 'PUBLISH_FAILED',
                    accountEmail: 'cliente@example.com',
                    listingNames: []
                }
            })
        });

        expect(rendered.subject).toBe('subject:OPERATOR');
    });

    it('parses an operator payload with the new REJECTED_WITH_AGREEMENT kind', async () => {
        const rendered = await operatorRenderer({
            row: row({
                template: 'account.claim-operator',
                payload: {
                    locale: 'es',
                    kind: 'REJECTED_WITH_AGREEMENT',
                    accountEmail: 'cliente@example.com',
                    listingNames: []
                }
            })
        });

        expect(rendered.subject).toBe('subject:OPERATOR');
    });
});
