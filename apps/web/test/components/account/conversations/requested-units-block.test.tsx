/**
 * @file requested-units-block.test.tsx
 * @description What an inquiry to a complex or a hotel asked for, above the
 * thread (HOS-55 U9.8): units, people and dates (AC-10.2), with the names the
 * conversation stored, so a deleted group still reads (AC-10.7). An inquiry
 * that names no unit shows no block.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-protected', () => ({
    protectedConversationsApi: {},
    ownerConversationsApi: {}
}));

import { ConversationPanel } from '../../../../src/components/account/conversations/ConversationPanel.client';
import type { InquiryDetails } from '../../../../src/lib/api/endpoints-protected';
import type { SupportedLocale } from '../../../../src/lib/i18n';

const INQUIRY: InquiryDetails = {
    checkIn: '2027-01-10',
    checkOut: '2027-01-14',
    guests: 8,
    requestedUnits: [
        { unitGroupId: 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5', name: 'Cabaña Coral', count: 2 },
        { unitGroupId: 'c3d4e5f6-a7b8-4c9d-ae1f-a2b3c4d5e6f7', name: 'Cabaña Jade', count: 1 }
    ]
};

const renderPanel = ({
    inquiry,
    locale = 'es',
    viewer = 'owner'
}: {
    readonly inquiry?: InquiryDetails;
    readonly locale?: SupportedLocale;
    readonly viewer?: 'owner' | 'guest';
}) =>
    render(
        <ConversationPanel
            locale={locale}
            viewer={viewer}
            conversationId="c1"
            initialMessages={[
                { id: 'm1', senderType: 'guest', body: 'Hola', createdAt: '2026-12-29T14:00:00Z' }
            ]}
            canReply={false}
            inquiry={inquiry}
        />
    );

/** The value next to a label; ICU's thin spaces read as plain ones. */
const valueNextTo = ({ block, label }: { readonly block: HTMLElement; readonly label: string }) =>
    within(block)
        .getByText(label)
        .parentElement?.querySelector('dd')
        ?.textContent?.replace(/\s/g, ' ');

describe('requested units block', () => {
    it.each(['owner', 'guest'] as const)('shows units, people and dates to the %s', (viewer) => {
        renderPanel({ inquiry: INQUIRY, viewer });
        const block = screen.getByRole('region', { name: 'Datos de la consulta' });

        expect(
            within(block)
                .getAllByRole('listitem')
                .map((item) => item.textContent)
        ).toEqual(['2 Cabaña Coral', '1 Cabaña Jade']);
        expect(valueNextTo({ block, label: 'Personas' })).toBe('8');
        expect(valueNextTo({ block, label: 'Fechas' })).toBe('10–14 ene');
    });

    it('stands above the thread', () => {
        renderPanel({ inquiry: INQUIRY });
        const block = screen.getByRole('region', { name: 'Datos de la consulta' });
        const thread = screen.getByRole('region', { name: 'Mensajes' });
        expect(block.compareDocumentPosition(thread)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it.each([
        ['en', 'Inquiry details', ['Units', 'People', 'Dates']],
        ['pt', 'Dados da consulta', ['Unidades', 'Pessoas', 'Datas']]
    ] as const)('is translated to %s', (locale, title, labels) => {
        renderPanel({ inquiry: INQUIRY, locale });
        const block = screen.getByRole('region', { name: title });
        expect(
            within(block)
                .getAllByRole('term')
                .map((term) => term.textContent)
        ).toEqual(labels);
    });

    it('leaves out the people and the dates the visitor did not give', () => {
        renderPanel({ inquiry: { requestedUnits: INQUIRY.requestedUnits, guests: null } });
        const block = screen.getByRole('region', { name: 'Datos de la consulta' });
        expect(within(block).getAllByRole('term')).toHaveLength(1);
    });

    it.each([
        ['null units (common listing or general inquiry)', { ...INQUIRY, requestedUnits: null }],
        ['no units field', { checkIn: '2027-01-10', guests: 2 }],
        ['an empty list', { ...INQUIRY, requestedUnits: [] }],
        ['no inquiry at all', undefined]
    ])('shows no block with %s', (_label, inquiry) => {
        const { container } = renderPanel({ inquiry });
        expect(screen.queryByText('Datos de la consulta')).not.toBeInTheDocument();
        expect(container.querySelectorAll('[data-kit-section]')).toHaveLength(1);
    });
});

/** `.astro` pages are not rendered by vitest here: their wiring is asserted at the source. */
describe('thread pages hand the inquiry to the panel', () => {
    it.each(['consultas', 'consultas-propietario'])('%s', (folder) => {
        const source = readFileSync(
            resolve(
                __dirname,
                `../../../../src/pages/[lang]/mi-cuenta/${folder}/[conversationId].astro`
            ),
            'utf8'
        );
        const inquiry = source.match(/^\s+inquiry=\{\{([\s\S]*?)\}\}/m)?.[1] ?? '';
        for (const field of ['checkIn', 'checkOut', 'guests', 'requestedUnits']) {
            expect(inquiry).toContain(`${field}: thread.conversation.${field}`);
        }
    });
});
