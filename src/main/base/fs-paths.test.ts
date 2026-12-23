/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/fs-paths.test.ts
* 
* Tests for the path containment helpers that decide whether a path stays inside a root folder.
* 
*/
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isInside, isInsideOrEqual, leavesBase } from './fs-paths';

describe('containment', () => {
    const root = join('X:', 'Game');

    it('accepts names that only start with two dots', () => {
        expect(isInside(root, join(root, '..data', 'x'))).toBe(true);
        expect(isInside(root, join(root, '...'))).toBe(true);
        expect(leavesBase('..data')).toBe(false);
    });

    it('refuses the parent, siblings and the root itself', () => {
        expect(isInside(root, join('X:', 'Other'))).toBe(false);
        expect(isInside(root, join(root, '..'))).toBe(false);
        expect(isInside(root, root)).toBe(false);
        expect(isInsideOrEqual(root, root)).toBe(true);
        expect(leavesBase('..')).toBe(true);
        expect(leavesBase(join('..', 'x'))).toBe(true);
    });
});
