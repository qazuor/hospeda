// @vitest-environment node
/** HOS-55 (US-10): the inquiry to a complex or hotel, which names the units and has no capacity. */
import { describe, expect, it } from 'vitest';
import {
    buildInquiryMessage,
    validateInquiryFields
} from '../../../src/lib/listing-contact/build-inquiry-message';

const UNITS = '2 cabañas "Cabaña Coral"';

describe('buildInquiryMessage with units', () => {
    it.each([
        ['es', 'Hola, somos 8. Quiero consultar por 2 u. ¿Tienen lugar del 9/1 al 11/1?'],
        [
            'en',
            'Hello, there are 8 of us. I would like to ask about 2 u. Do you have room from 1/9 to 1/11?'
        ],
        ['pt', 'Olá, somos 8. Gostaria de consultar sobre 2 u. Vocês têm vaga de 09/01 a 11/01?']
    ] as const)('names the people, the units and the dates in %s (AC-10.1)', (locale, message) => {
        const result = buildInquiryMessage({
            locale,
            checkIn: '2027-01-09',
            checkOut: '2027-01-11',
            guests: 8,
            units: '2 u'
        });

        expect(result).toEqual({ message });
    });

    it.each([
        [{ units: UNITS }, `Hola. Quiero consultar por ${UNITS}. ¿Tienen lugar?`],
        [
            { units: UNITS, guests: 1 },
            `Hola, es para 1 persona. Quiero consultar por ${UNITS}. ¿Tienen lugar?`
        ],
        [{ units: null, guests: 8 }, 'Hola, somos 8. ¿Tienen lugar?'],
        [{ units: null, checkIn: '2027-01-09' }, 'Hola. ¿Tienen lugar a partir del 9/1?'],
        [{ units: null }, 'Hola, me interesa este alojamiento.']
    ] as const)('says only what was chosen (%j)', (fields, message) => {
        expect(buildInquiryMessage({ locale: 'es', ...fields })).toEqual({ message });
    });

    it('accepts any party size, however large (AC-10.6)', () => {
        expect(validateInquiryFields({ locale: 'es', guests: 150, units: UNITS })).toBeUndefined();
    });

    it.each([0, -1, 1.5, Number.NaN])('still refuses %s people', (guests) => {
        expect(buildInquiryMessage({ locale: 'es', guests, units: null })).toEqual({
            errors: { guests: 'Ingresá un número entero, desde 1.' }
        });
    });
});
