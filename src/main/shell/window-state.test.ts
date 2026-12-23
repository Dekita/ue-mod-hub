/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/window-state.test.ts
* 
* Tests for restoring saved window bounds against the available screens.
* 
*/
import { describe, expect, it } from 'vitest';
import { restoreBounds } from './window-state';

const limits = { defaultWidth: 1280, defaultHeight: 830, minWidth: 960, minHeight: 600 };
const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const right = { x: 1920, y: 0, width: 2560, height: 1400 };

describe('restoreBounds', () => {
    it('returns centred defaults without saved state', () => {
        expect(restoreBounds(null, [primary], limits)).toEqual({ width: 1280, height: 830, maximized: false });
    });

    it('keeps saved bounds that are on a display', () => {
        const saved = { x: 100, y: 50, width: 1300, height: 900, maximized: false };
        expect(restoreBounds(saved, [primary], limits)).toEqual(saved);
        const onSecond = { x: 2000, y: 100, width: 1500, height: 1000, maximized: true };
        expect(restoreBounds(onSecond, [primary, right], limits)).toEqual(onSecond);
    });

    it('centres a window whose title bar is off every display (e.g. monitor unplugged)', () => {
        const saved = { x: 2000, y: 100, width: 1500, height: 1000, maximized: false };
        expect(restoreBounds(saved, [primary], limits)).toEqual({ width: 1500, height: 1000, maximized: false });
        const aboveTop = { x: 100, y: -500, width: 1200, height: 800, maximized: false };
        expect(restoreBounds(aboveTop, [primary], limits).x).toBeUndefined();
    });

    it('accepts a window partly off-screen as long as its title strip is reachable', () => {
        const saved = { x: 1700, y: 200, width: 1200, height: 800, maximized: false };
        expect(restoreBounds(saved, [primary], limits)).toMatchObject({ x: 1700, y: 200 });
        const tooFar = { x: 1850, y: 200, width: 1200, height: 800, maximized: false };
        expect(restoreBounds(tooFar, [primary], limits).x).toBeUndefined();
    });

    it('clamps sizes to the minimum and to the largest display', () => {
        const tiny = { x: 10, y: 10, width: 200, height: 150, maximized: false };
        expect(restoreBounds(tiny, [primary], limits)).toMatchObject({ width: 960, height: 600 });
        const huge = { x: 0, y: 0, width: 5000, height: 4000, maximized: false };
        expect(restoreBounds(huge, [primary], limits)).toMatchObject({ x: 0, y: 0, width: 1920, height: 1040 });
    });

    it('handles missing coordinates and odd input', () => {
        expect(restoreBounds({ x: null, y: null, width: 1000, height: 700, maximized: true }, [primary], limits)).toEqual({
            width: 1000,
            height: 700,
            maximized: true,
        });
        expect(restoreBounds({ x: 0, y: 0, width: Number.NaN, height: 700, maximized: false }, [primary], limits)).toEqual({
            width: 1280,
            height: 830,
            maximized: false,
        });
        expect(restoreBounds({ x: 10, y: 10, width: 1000, height: 700, maximized: false }, [], limits)).toEqual({
            width: 1000,
            height: 700,
            maximized: false,
        });
    });
});
