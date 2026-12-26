import { ContactInfoSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    nullifyClearedContactBlocks,
    omitEmptyContactBlocks
} from '../social-networks-payload.utils';

/**
 * HOS-1262: `socialNetworks` is a merged JSONB column, so a cleared network has
 * to reach the API as `null` — an omitted key keeps the stored link and `''`
 * fails `SocialNetworkSchema`'s URL check.
 */
describe('nullifyClearedContactBlocks', () => {
    it('turns an emptied network into an explicit null and keeps the filled ones', () => {
        const result = nullifyClearedContactBlocks({
            payload: {
                socialNetworks: { facebook: '', instagram: 'https://instagram.com/x' }
            }
        });

        expect(result).toStrictEqual({
            socialNetworks: { facebook: null, instagram: 'https://instagram.com/x' }
        });
    });

    it('treats whitespace-only input as cleared', () => {
        const result = nullifyClearedContactBlocks({
            payload: { socialNetworks: { twitter: '   ' } }
        });

        expect(result).toStrictEqual({ socialNetworks: { twitter: null } });
    });

    it('leaves other payload keys untouched, empty strings included', () => {
        const result = nullifyClearedContactBlocks({
            payload: { name: 'Acme', description: '', socialNetworks: { youtube: '' } }
        });

        expect(result).toStrictEqual({
            name: 'Acme',
            description: '',
            socialNetworks: { youtube: null }
        });
    });

    it('returns a payload without socialNetworks unchanged', () => {
        expect(nullifyClearedContactBlocks({ payload: { name: 'Acme' } })).toStrictEqual({
            name: 'Acme'
        });
    });

    it('passes a non-object socialNetworks value through', () => {
        expect(nullifyClearedContactBlocks({ payload: { socialNetworks: null } })).toStrictEqual({
            socialNetworks: null
        });
    });

    it('does not mutate its input', () => {
        const social = { facebook: '' };
        const payload = { socialNetworks: social };

        nullifyClearedContactBlocks({ payload });

        expect(social).toStrictEqual({ facebook: '' });
    });
});

/** HOS-3874: `contactInfo` is merged the same way, so it follows the same rule. */
describe('nullifyClearedContactBlocks — contactInfo (HOS-3874)', () => {
    it('nulls a cleared phone, email and website and keeps the filled values', () => {
        const { contactInfo } = nullifyClearedContactBlocks({
            payload: {
                contactInfo: {
                    mobilePhone: '',
                    workEmail: ' ',
                    website: '',
                    whatsapp: '+54 9 3442 123456',
                    personalEmail: null
                }
            }
        });

        expect(contactInfo).toStrictEqual({
            mobilePhone: null,
            workEmail: null,
            website: null,
            whatsapp: '+54 9 3442 123456',
            personalEmail: null
        });
        expect(ContactInfoSchema.safeParse(contactInfo).success).toBe(true);
    });

    it('normalises both blocks of one payload and nothing else', () => {
        expect(
            nullifyClearedContactBlocks({
                payload: {
                    summary: '',
                    contactInfo: { website: '' },
                    socialNetworks: { facebook: '' }
                }
            })
        ).toStrictEqual({
            summary: '',
            contactInfo: { website: null },
            socialNetworks: { facebook: null }
        });
    });
});

describe('omitEmptyContactBlocks (HOS-3874)', () => {
    it('drops the empty entries, keeps the filled ones and leaves other keys alone', () => {
        const payload = {
            summary: '',
            contactInfo: { mobilePhone: '', website: 'https://casa.test' },
            socialNetworks: { facebook: ' ' }
        };

        expect(omitEmptyContactBlocks({ payload })).toStrictEqual({
            summary: '',
            contactInfo: { website: 'https://casa.test' }
        });
        expect(payload.contactInfo).toStrictEqual({
            mobilePhone: '',
            website: 'https://casa.test'
        });
    });
});
