/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/window-state.ts
* 
* Computes restored window bounds from saved state and screen data with pure logic.
* 
* Window bounds restore logic. Pure; the shell feeds it `screen` data.
* 
*/

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface SavedBounds {
    x: number | null;
    y: number | null;
    width: number;
    height: number;
    maximized: boolean;
}

export interface RestoredBounds {
    /** Undefined x/y lets Electron centre the window. */
    x?: number;
    y?: number;
    width: number;
    height: number;
    maximized: boolean;
}

export interface BoundsLimits {
    defaultWidth: number;
    defaultHeight: number;
    minWidth: number;
    minHeight: number;
}

/** Height of the renderer-drawn title bar strip that must be reachable to drag the window. */
const TITLE_STRIP = 32;
/** Minimum horizontal part of the title strip that must be on a display. */
const MIN_VISIBLE_WIDTH = 120;

function titleStripVisible(bounds: Rect, area: Rect): boolean {
    const left = Math.max(bounds.x, area.x);
    const right = Math.min(bounds.x + bounds.width, area.x + area.width);
    const top = Math.max(bounds.y, area.y);
    const bottom = Math.min(bounds.y + TITLE_STRIP, area.y + area.height);
    return right - left >= Math.min(MIN_VISIBLE_WIDTH, bounds.width) && bottom - top >= TITLE_STRIP / 2 && bounds.y >= area.y;
}

/**
 * Restores saved bounds if the window's title strip lands on one of `workAreas`; otherwise returns
 * centred defaults. Sizes are clamped to the minimum and to the largest work area.
 */
export function restoreBounds(saved: SavedBounds | null, workAreas: Rect[], limits: BoundsLimits): RestoredBounds {
    const largest = workAreas.reduce<{ width: number; height: number }>(
        (acc, a) => ({ width: Math.max(acc.width, a.width), height: Math.max(acc.height, a.height) }),
        { width: 0, height: 0 },
    );
    const clampSize = (value: number, min: number, max: number): number => {
        const upper = max > 0 ? Math.max(min, max) : Number.POSITIVE_INFINITY;
        return Math.round(Math.min(Math.max(value, min), upper));
    };
    const fallback = (maximized: boolean): RestoredBounds => ({
        width: clampSize(limits.defaultWidth, limits.minWidth, largest.width),
        height: clampSize(limits.defaultHeight, limits.minHeight, largest.height),
        maximized,
    });

    if (!saved) return fallback(false);
    if (!Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return fallback(saved.maximized === true);

    const width = clampSize(saved.width, limits.minWidth, largest.width);
    const height = clampSize(saved.height, limits.minHeight, largest.height);
    if (saved.x === null || saved.y === null || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) {
        return { width, height, maximized: saved.maximized };
    }
    const bounds = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
    if (!workAreas.some((area) => titleStripVisible(bounds, area))) {
        return { width, height, maximized: saved.maximized };
    }
    return { ...bounds, maximized: saved.maximized };
}
