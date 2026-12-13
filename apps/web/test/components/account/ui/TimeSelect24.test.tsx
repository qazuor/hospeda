import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildTimeOptions, TimeSelect24 } from '@/components/account/ui/TimeSelect24';

describe('buildTimeOptions (HOS-2920)', () => {
    it('lists every quarter hour of a 24-hour day, never AM/PM', () => {
        const options = buildTimeOptions();
        expect(options).toHaveLength(96);
        expect(options[0]).toBe('00:00');
        expect(options.at(-1)).toBe('23:45');
        expect(options.every((option) => /^\d{2}:\d{2}$/.test(option))).toBe(true);
    });

    it('appends 24:00 only when asked', () => {
        expect(buildTimeOptions({ allowEndOfDay: true }).at(-1)).toBe('24:00');
        expect(buildTimeOptions()).not.toContain('24:00');
    });
});

describe('TimeSelect24', () => {
    it('keeps an off-grid stored value selectable instead of rewriting it', () => {
        render(
            <TimeSelect24
                aria-label="hora"
                value="18:20"
                onValueChange={vi.fn()}
            />
        );
        expect((screen.getByLabelText('hora') as HTMLSelectElement).value).toBe('18:20');
    });

    it('reports the picked value', () => {
        const onValueChange = vi.fn();
        render(
            <TimeSelect24
                aria-label="hora"
                value="09:00"
                onValueChange={onValueChange}
            />
        );
        fireEvent.change(screen.getByLabelText('hora'), { target: { value: '13:30' } });
        expect(onValueChange).toHaveBeenCalledWith('13:30');
    });
});
