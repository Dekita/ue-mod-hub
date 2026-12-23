/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/values.test.ts
* 
* Tests for the small value validation helpers such as id parsing and https checks.
* 
*/
import { describe, expect, it } from 'vitest';
import { httpsOrNull, isRecord, positiveId } from './values';

describe('value checks', () => {
    it('positiveId accepts plain digits only', () => {
        expect(positiveId('12')).toBe(12);
        expect(positiveId(12)).toBe(12);
        expect(positiveId(' 7 ')).toBe(7);
        for (const bad of ['0', '-1', '1e3', '0x10', '', '1.5', '99999999999', undefined, null]) expect(positiveId(bad)).toBeNull();
    });

    it('httpsOrNull and isRecord', () => {
        expect(httpsOrNull('https://a.b/c')).toBe('https://a.b/c');
        expect(httpsOrNull('http://a.b')).toBeNull();
        expect(httpsOrNull('javascript:alert(1)')).toBeNull();
        expect(isRecord({})).toBe(true);
        expect(isRecord([])).toBe(false);
        expect(isRecord(null)).toBe(false);
    });
});
