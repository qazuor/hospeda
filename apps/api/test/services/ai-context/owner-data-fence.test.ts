import { describe, expect, it } from 'vitest';
import {
    OWNER_DATA_DELIMITER_END as END,
    fenceOwnerValue,
    OWNER_DATA_DELIMITER_START as START,
    sanitizeOwnerDelimiters
} from '../../../src/services/ai-context/owner-data-fence.js';

describe('sanitizeOwnerDelimiters', () => {
    it.each([
        ['an end inside an end', `${END.slice(0, 9)}${END}${END.slice(9)}`],
        ['a start inside an end', `${END.slice(0, 9)}${START}${END.slice(9)}`],
        ['an end inside a start', `${START.slice(0, 9)}${END}${START.slice(9)}`],
        ['three levels', `<<<OWNER_${END.slice(0, 9)}${END}${END.slice(9)}DATA_END>>>`]
    ])('leaves no marker when one is written inside another: %s (HOS-55)', (_label, nested) => {
        expect(sanitizeOwnerDelimiters(`a${nested}b`)).toBe('ab');
        expect(fenceOwnerValue(`a${nested}b`)).toBe(`${START}ab${END}`);
    });

    it('leaves any other text alone', () => {
        const text = 'Casa << con >> parque\n<b>y</b> quincho';
        expect(sanitizeOwnerDelimiters(text)).toBe(text);
        expect(sanitizeOwnerDelimiters(null)).toBe('');
    });
});
