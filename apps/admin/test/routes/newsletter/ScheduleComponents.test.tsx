import {
    applyDynamicBlockDefaults,
    CreateNewsletterScheduleVersionSchema,
    NewsletterScheduleFrequencyEnum as Frequency,
    NewsletterContentTypeEnum,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum,
    type NewsletterSchedule,
    NewsletterScheduleSendModeEnum,
    NewsletterSoftCapPolicyEnum as Policy
} from '@repo/schemas';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RichTextEditorHandle, TiptapDocument } from '@/components/newsletter/RichTextEditor';
import { ContentFields } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ContentFields';
import {
    RecurrenceFields,
    recurrenceDraft
} from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/RecurrenceFields';
import { ScheduleEditor } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleForms';
import {
    CalendarSlots,
    SimulationOutput
} from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/SchedulePreview';
import { SoftCapWarning } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/SoftCapWarning';
import {
    contentDraft,
    inspectContent,
    synchronizeBlocks,
    versionPayload
} from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/schedule-content';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'en',
        tPlural: (key: string, count: number) =>
            `${key.split('.').at(-1)}_${count === 1 ? 'one' : 'other'} ${count}`,
        t: (key: string, params?: Record<string, unknown>) =>
            [key.split('.').at(-1), ...Object.values(params ?? {})].join(' ')
    })
}));
const { useScheduleConfig } = vi.hoisted(() => ({
    useScheduleConfig: vi.fn<() => { data: { weeklyCap?: number; softCapDays: number } }>(() => ({
        data: { weeklyCap: 2, softCapDays: 7 }
    }))
}));
vi.mock('@/hooks/newsletter/use-newsletter-schedules', () => ({ useScheduleConfig }));
it('reports unavailable weekly cap when an older API only returns the day window', () => {
    useScheduleConfig.mockReturnValueOnce({ data: { softCapDays: 7 } });
    render(
        <SoftCapWarning
            frequency={Frequency.DAILY}
            policy={Policy.RESPECT}
        />
    );
    expect(screen.getByRole('status')).toHaveTextContent('configError');
});

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));

vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: ({
        onChange,
        enableDynamicBlocks,
        value,
        ref
    }: {
        onChange: (doc: TiptapDocument) => void;
        enableDynamicBlocks?: boolean;
        value?: TiptapDocument | null;
        ref?: Ref<RichTextEditorHandle>;
    }) => {
        const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
        const flush = () => {
            if (!timer.current) return;
            clearTimeout(timer.current);
            timer.current = undefined;
            onChange({
                type: 'doc',
                content: [
                    ...(value?.content ?? []),
                    { type: 'paragraph', content: [{ type: 'text', text: 'Edition text' }] }
                ]
            });
        };
        useImperativeHandle(ref, () => ({
            flush,
            hasPendingChanges: () => timer.current !== undefined
        }));
        useEffect(() => () => clearTimeout(timer.current), []);
        return (
            <button
                type="button"
                data-block-config={!!enableDynamicBlocks}
                onClick={() => {
                    clearTimeout(timer.current);
                    timer.current = setTimeout(flush, 200);
                }}
            >
                Write edition
            </button>
        );
    }
}));

afterEach(cleanup);

function block({ key }: Readonly<{ key: string }>) {
    return {
        type: 'dynamicBlock',
        attrs: {
            blockKey: key,
            config: JSON.stringify(
                applyDynamicBlockDefaults({
                    config: {
                        blockKey: key,
                        source: NewsletterDynamicSourceEnum.NEWEST,
                        entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION,
                        count: 2
                    },
                    dynamicBlockCount: 2
                })
            )
        }
    };
}

function DraftFixture() {
    const [value, setValue] = useState({
        ...contentDraft({}),
        enabledLocales: ['es', 'en'] as const,
        bodies: {
            es: {
                subject: 'ES',
                publicName: 'ES',
                bodyJson: {
                    type: 'doc' as const,
                    content: [block({ key: 'k-aaaa1111' })]
                }
            }
        }
    } as ReturnType<typeof contentDraft>);
    return (
        <>
            <ContentFields
                value={value}
                onChange={setValue}
                disabled={false}
            />
            <output data-testid="draft">{JSON.stringify(value.bodies)}</output>
        </>
    );
}

describe('schedule components', () => {
    it('retains the loaded role segmentation when editing a What’s New subject', () => {
        const id = crypto.randomUUID();
        const config = applyDynamicBlockDefaults({
            config: {
                blockKey: 'k-abcd1234',
                entityType: NewsletterDynamicEntityTypeEnum.WHATS_NEW,
                source: NewsletterDynamicSourceEnum.PUBLISHED_SINCE_LAST_EDITION,
                count: 1,
                ifBelowMin: NewsletterIfBelowMinEnum.SKIP_RUN
            },
            dynamicBlockCount: 1
        });
        const value = contentDraft({
            version: {
                id,
                scheduleId: id,
                versionNumber: 1,
                createdBy: id,
                createdAt: new Date(),
                sendMode: NewsletterScheduleSendModeEnum.AUTO,
                contentType: NewsletterContentTypeEnum.PRODUCT_NEWS,
                segmentBy: 'roles',
                softCapPolicy: Policy.IGNORE,
                enabledLocales: ['es'],
                catchUpWindowHours: 12,
                reviewWindowHours: null,
                blocks: [config]
            },
            bodies: [
                {
                    id,
                    versionId: id,
                    createdAt: new Date(),
                    locale: 'es',
                    subject: 'Seeded subject',
                    publicName: 'What’s New',
                    bodyJson: {
                        type: 'doc',
                        content: [
                            {
                                type: 'dynamicBlock',
                                attrs: {
                                    blockKey: config.blockKey,
                                    config: JSON.stringify(config)
                                }
                            }
                        ]
                    }
                }
            ]
        });

        const spanish = value.bodies.es;
        if (!spanish) throw new Error('Expected the loaded Spanish body');
        const payload = versionPayload({
            value: {
                ...value,
                bodies: { es: { ...spanish, subject: 'Edited subject' } }
            }
        });

        expect(CreateNewsletterScheduleVersionSchema.parse(payload)).toMatchObject({
            segmentBy: 'roles',
            bodies: [{ subject: 'Edited subject' }]
        });
    });

    it('shows a stored What’s New version as stored and saves it unchanged (HOS-2976)', async () => {
        const id = crypto.randomUUID();
        const config = applyDynamicBlockDefaults({
            config: {
                blockKey: 'k-abcd1234',
                entityType: NewsletterDynamicEntityTypeEnum.WHATS_NEW,
                source: NewsletterDynamicSourceEnum.PUBLISHED_SINCE_LAST_EDITION,
                count: 1,
                ifBelowMin: NewsletterIfBelowMinEnum.SKIP_RUN
            },
            dynamicBlockCount: 1
        });
        const version = {
            id,
            scheduleId: id,
            versionNumber: 1,
            createdBy: id,
            createdAt: new Date(),
            sendMode: NewsletterScheduleSendModeEnum.AUTO,
            contentType: NewsletterContentTypeEnum.PRODUCT_NEWS,
            segmentBy: 'roles' as const,
            softCapPolicy: Policy.IGNORE,
            enabledLocales: ['es' as const],
            catchUpWindowHours: 12,
            reviewWindowHours: null,
            blocks: [config]
        };
        const bodies = [
            {
                id,
                versionId: id,
                createdAt: new Date(),
                locale: 'es' as const,
                subject: 'Seeded subject',
                publicName: 'What’s New',
                bodyJson: {
                    type: 'doc' as const,
                    content: [
                        {
                            type: 'dynamicBlock',
                            attrs: { blockKey: config.blockKey, config: JSON.stringify(config) }
                        }
                    ]
                }
            }
        ];
        const save = vi.fn().mockResolvedValue({ schedule: {}, version, bodies });
        render(
            <ScheduleEditor
                mode="edit"
                disabled={false}
                schedule={{ frequency: Frequency.WEEKLY } as NewsletterSchedule}
                version={version}
                bodies={bodies}
                save={save}
            />
        );

        expect(screen.getByLabelText('contentTypeLabel')).toHaveValue(
            NewsletterContentTypeEnum.PRODUCT_NEWS
        );
        fireEvent.click(screen.getByRole('button', { name: 'saveVersion' }));

        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        expect(save.mock.calls[0]?.[0]).toMatchObject({
            contentType: NewsletterContentTypeEnum.PRODUCT_NEWS,
            segmentBy: 'roles',
            blocks: [
                {
                    entityType: NewsletterDynamicEntityTypeEnum.WHATS_NEW,
                    source: NewsletterDynamicSourceEnum.PUBLISHED_SINCE_LAST_EDITION
                }
            ]
        });
    });

    it('keeps the pending canonical edit when its locale is immediately disabled', () => {
        render(<DraftFixture />);

        fireEvent.click(screen.getByRole('button', { name: 'Write edition' }));
        fireEvent.click(screen.getByRole('checkbox', { name: 'es' }));

        expect(
            JSON.parse(screen.getByTestId('draft').textContent ?? '{}').es.bodyJson.content
        ).toContainEqual({
            type: 'paragraph',
            content: [{ type: 'text', text: 'Edition text' }]
        });
    });

    it('collects pending translated text before synchronizing shared blocks', () => {
        render(<DraftFixture />);
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'en' }), { button: 0, ctrlKey: false });

        fireEvent.click(screen.getByRole('button', { name: 'Write edition' }));
        fireEvent.click(screen.getByRole('button', { name: 'syncBlocks es' }));

        expect(
            JSON.parse(screen.getByTestId('draft').textContent ?? '{}').en.bodyJson.content
        ).toEqual([
            { type: 'paragraph', content: [{ type: 'text', text: 'Edition text' }] },
            block({ key: 'k-aaaa1111' })
        ]);
    });
    it('lets only the first enabled locale configure blocks, even before it has a body', () => {
        const value = {
            ...contentDraft({}),
            enabledLocales: ['en', 'es'] as const,
            bodies: {
                es: {
                    subject: 'ES',
                    publicName: 'ES',
                    bodyJson: { type: 'doc' as const, content: [block({ key: 'k-aaaa1111' })] }
                }
            }
        };
        render(
            <ContentFields
                value={value}
                onChange={vi.fn()}
                disabled={false}
            />
        );
        expect(screen.getByRole('button', { name: 'Write edition' })).toHaveAttribute(
            'data-block-config',
            'true'
        );

        fireEvent.mouseDown(screen.getByRole('tab', { name: 'es' }), { button: 0, ctrlKey: false });

        expect(screen.getByText('sharedBlock en')).toBeVisible();
        for (const editor of screen.getAllByRole('button', { name: 'Write edition' })) {
            expect(editor).toHaveAttribute('data-block-config', 'false');
        }
        expect(inspectContent({ value }).canonical).toBe('en');
    });

    it('warns below, but not on, the server’s seven-day soft-cap boundary', () => {
        const { rerender } = render(
            <SoftCapWarning
                frequency={Frequency.DAILY}
                policy={Policy.RESPECT}
            />
        );
        expect(screen.getByRole('status')).toHaveTextContent('softCapWarning_other 2');

        rerender(
            <SoftCapWarning
                frequency={Frequency.WEEKLY}
                policy={Policy.RESPECT}
            />
        );
        expect(screen.queryByRole('status')).toBeNull();
        rerender(
            <SoftCapWarning
                frequency={Frequency.DAILY}
                policy={Policy.IGNORE}
            />
        );
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('makes recurrence fields read-only independently from content', () => {
        render(
            <RecurrenceFields
                value={recurrenceDraft({})}
                disabled
                onChange={vi.fn()}
            />
        );

        expect(screen.getByLabelText('frequencyLabel')).toBeDisabled();
        expect(screen.getByLabelText('time')).toBeDisabled();
    });

    it('submits the last debounced body edit while allowing a missing enabled translation', async () => {
        const save = vi.fn().mockResolvedValue(undefined);
        render(
            <ScheduleEditor
                mode="create"
                save={save}
            />
        );
        fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Test template' } });
        fireEvent.change(screen.getByLabelText('contentTypeLabel'), {
            target: { value: 'offers' }
        });
        fireEvent.click(screen.getByRole('checkbox', { name: 'en' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'subject' }), {
            target: { value: 'Test subject' }
        });
        fireEvent.change(screen.getByRole('textbox', { name: 'publicName' }), {
            target: { value: 'Test sender' }
        });

        fireEvent.click(screen.getByRole('button', { name: 'Write edition' }));
        fireEvent.click(screen.getByRole('button', { name: 'create' }));

        await waitFor(() =>
            expect(save).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'Test template',
                    version: expect.objectContaining({
                        enabledLocales: ['es', 'en'],
                        bodies: [expect.objectContaining({ locale: 'es', subject: 'Test subject' })]
                    })
                })
            )
        );
        expect(screen.getByText('locale_without_body en')).toBeVisible();
    });

    it('preserves reordered keys, detects an extra key and synchronizes another locale', () => {
        const first = block({ key: 'k-aaaa1111' });
        const second = block({ key: 'k-bbbb2222' });
        const value = {
            ...contentDraft({}),
            contentType: NewsletterContentTypeEnum.OFFERS,
            enabledLocales: ['es', 'en', 'pt'] as const,
            bodies: {
                es: {
                    subject: 'ES',
                    publicName: 'ES',
                    bodyJson: { type: 'doc' as const, content: [second, first] }
                },
                en: {
                    subject: 'EN',
                    publicName: 'EN',
                    bodyJson: {
                        type: 'doc' as const,
                        content: [first, block({ key: 'extra-key' })]
                    }
                }
            }
        };
        expect(inspectContent({ value })).toMatchObject({ mismatch: ['en'], missing: ['pt'] });

        const synced = synchronizeBlocks({ value, locale: 'en' });
        const parsed = CreateNewsletterScheduleVersionSchema.safeParse(
            versionPayload({ value: synced })
        );

        expect(parsed.success).toBe(true);
        expect(parsed.data?.blocks.map(({ blockKey }) => blockKey)).toEqual([
            'k-bbbb2222',
            'k-aaaa1111'
        ]);
        expect(
            parsed.data?.bodies[1]?.bodyJson.content.map(({ attrs }) => attrs?.blockKey)
        ).toEqual(['k-aaaa1111', 'k-bbbb2222']);
    });

    it('shows skip and end flags on their slots using Argentina time', () => {
        render(
            <CalendarSlots
                slots={[
                    {
                        slotAt: '2026-01-01T12:00:00Z',
                        localDate: '2026-01-01',
                        skipped: true,
                        afterEnd: false,
                        draftAt: null
                    },
                    {
                        slotAt: '2026-01-02T12:00:00Z',
                        localDate: '2026-01-02',
                        skipped: false,
                        afterEnd: true,
                        draftAt: null
                    },
                    {
                        slotAt: '2026-01-03T12:00:00Z',
                        localDate: '2026-01-03',
                        skipped: false,
                        afterEnd: true,
                        draftAt: null
                    }
                ]}
            />
        );

        expect(screen.getByText('skipped')).toBeInTheDocument();
        expect(screen.getAllByText('afterEnd')).toHaveLength(2);
        expect(screen.getAllByText(/9:00 AM/)).toHaveLength(3);
    });

    it('isolates rendered HTML and presents actual excluded audience and skip diagnostics', () => {
        const html = '<p id="server-html">Server content</p>';
        const send = vi.fn();
        render(
            <SimulationOutput
                sending={false}
                send={send}
                result={{
                    simulationId: '00000000-0000-4000-8000-000000000001',
                    versionNumber: 2,
                    perLocale: [{ locale: 'es', subject: 'Spanish', html, itemsByBlock: {} }],
                    report: { blocks: [] },
                    warnings: ['locale_without_body:en'],
                    wouldSkip: { reason: 'below_min' },
                    nextSlotHasSkipNextRun: true,
                    excludedByMissingLocale: { total: 5, byLocale: { en: 3, pt: 2 } }
                }}
            />
        );

        expect(screen.getByTitle('iframe es')).toHaveAttribute('sandbox', '');
        expect(screen.getByTitle('iframe es')).toHaveAttribute('srcdoc', html);
        expect(document.querySelector('#server-html')).toBeNull();
        expect(screen.getByText('excluded_other 5')).toBeVisible();
        expect(screen.getByText('en: 3')).toBeVisible();
        expect(screen.getByText('pt: 2')).toBeVisible();
        expect(screen.getByText('skipNextNotice')).toBeVisible();
        expect(screen.getByText('wouldSkip: below_min')).toBeVisible();
        expect(screen.getByText('locale_without_body en')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'testSend' }));
        expect(send).toHaveBeenCalledWith({
            locale: 'es',
            simulationId: '00000000-0000-4000-8000-000000000001'
        });
    });

    it('previews and test-sends the selected segment when two tabs share a locale', () => {
        const send = vi.fn();
        const simulationId = '00000000-0000-4000-8000-000000000001';
        const tourist = {
            locale: 'en' as const,
            segmentKey: 'a'.repeat(64),
            subject: 'English edition',
            html: '<p>Tourist item</p>',
            itemsByBlock: { news: ['tourist'] }
        };
        const owner = {
            ...tourist,
            segmentKey: 'b'.repeat(64),
            html: '<p>Tourist item</p><p>Owner item</p>',
            itemsByBlock: { news: ['tourist', 'owner'] }
        };
        render(
            <SimulationOutput
                sending={false}
                send={send}
                result={{
                    simulationId,
                    versionNumber: 1,
                    perLocale: [tourist, owner],
                    report: { blocks: [] },
                    warnings: [],
                    wouldSkip: null,
                    nextSlotHasSkipNextRun: false,
                    excludedByMissingLocale: { total: 0, byLocale: {} }
                }}
            />
        );

        expect(screen.getByTitle('iframe segmentPreview_one en 1 1')).toHaveAttribute(
            'srcdoc',
            tourist.html
        );
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'segmentPreview_other en 2 2' }), {
            button: 0
        });
        expect(screen.getByTitle('iframe segmentPreview_other en 2 2')).toHaveAttribute(
            'srcdoc',
            owner.html
        );
        fireEvent.click(screen.getByRole('button', { name: 'testSend' }));

        expect(send).toHaveBeenCalledExactlyOnceWith({
            locale: 'en',
            simulationId,
            segmentKey: owner.segmentKey
        });
    });
});
