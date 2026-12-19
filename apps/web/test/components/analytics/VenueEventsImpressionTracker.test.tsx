/**
 * @file VenueEventsImpressionTracker.test.tsx
 * @description Component tests for the headless agenda impression island (HOS-2265).
 */

import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    VENUE_EVENT_ID_ATTRIBUTE,
    VENUE_EVENTS_SECTION_ID,
    VenueEventsImpressionTracker
} from '@/components/analytics/VenueEventsImpressionTracker.client';

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }));
vi.mock('@/lib/analytics/interaction-capture', () => ({
    sendInteractionBeacon: mockSend
}));

const VENUE = '550e8400-e29b-41d4-a716-446655440000';
const EVENT_1 = '660e8400-e29b-41d4-a716-446655440000';
const EVENT_2 = '770e8400-e29b-41d4-a716-446655440000';

type ObserverCallback = (entries: { isIntersecting: boolean }[], observer: unknown) => void;

function mountSection(eventIds: readonly string[]): HTMLElement {
    const section = document.createElement('section');
    section.id = VENUE_EVENTS_SECTION_ID;
    section.innerHTML = eventIds
        .map((id) => `<div ${VENUE_EVENT_ID_ATTRIBUTE}="${id}"></div>`)
        .join('');
    document.body.appendChild(section);
    return section;
}

describe('VenueEventsImpressionTracker', () => {
    let callback: ObserverCallback | undefined;
    let observed: Element[];

    beforeEach(() => {
        vi.clearAllMocks();
        callback = undefined;
        observed = [];
        class ControllableIntersectionObserver {
            constructor(cb: ObserverCallback) {
                callback = cb;
            }
            observe(element: Element): void {
                observed.push(element);
            }
            unobserve(): void {}
            disconnect(): void {}
        }
        vi.stubGlobal('IntersectionObserver', ControllableIntersectionObserver);
        document.body.innerHTML = '';
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('sends ONE impression beacon with the rendered ids when the section enters the viewport', () => {
        const section = mountSection([EVENT_1, EVENT_2]);
        render(<VenueEventsImpressionTracker entityId={VENUE} />);

        expect(observed).toEqual([section]);
        expect(mockSend).not.toHaveBeenCalled();

        act(() => {
            callback?.([{ isIntersecting: true }], {});
        });

        expect(mockSend).toHaveBeenCalledTimes(1);
        expect(mockSend).toHaveBeenCalledWith({
            entityType: 'VENUE',
            entityId: VENUE,
            kind: 'EVENT_IMPRESSION',
            eventIds: [EVENT_1, EVENT_2]
        });
    });

    it('sends nothing when the section never enters the viewport', () => {
        mountSection([EVENT_1]);
        render(<VenueEventsImpressionTracker entityId={VENUE} />);

        act(() => {
            callback?.([{ isIntersecting: false }], {});
        });

        expect(mockSend).not.toHaveBeenCalled();
    });

    it('sends nothing when the section has no events', () => {
        mountSection([]);
        render(<VenueEventsImpressionTracker entityId={VENUE} />);

        act(() => {
            callback?.([{ isIntersecting: true }], {});
        });

        expect(mockSend).not.toHaveBeenCalled();
    });

    it('sends nothing when IntersectionObserver is unavailable', () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        mountSection([EVENT_1]);
        render(<VenueEventsImpressionTracker entityId={VENUE} />);

        expect(mockSend).not.toHaveBeenCalled();
    });
});
