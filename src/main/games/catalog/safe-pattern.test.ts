/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/games/catalog/safe-pattern.test.ts
*
* Tests for the matcher that runs a config's patterns: it agrees with RegExp on what configs write,
* refuses what it can not match in a bounded time, and stays fast on patterns built to stall RegExp.
*
*/
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_SUBJECT_LENGTH, patternMatches, patternProblem, safePattern, wildcardMatches } from './safe-pattern';

/** Every `pathPattern` and `asset` in the configs shipped with the app. */
function shippedPatterns(): string[] {
    const root = join(process.cwd(), 'resources', 'games');
    const found = new Set<string>();
    const walk = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(walk);
        if (!value || typeof value !== 'object') return;
        for (const [key, inner] of Object.entries(value)) {
            if ((key === 'pathPattern' || key === 'asset') && typeof inner === 'string') found.add(inner);
            else walk(inner);
        }
    };
    for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(JSON.parse(readFileSync(join(root, entry.name, 'game.json'), 'utf8')));
    }
    return [...found];
}

const SUBJECTS = [
    'UE4SS_v3.0.1.zip',
    'zDEV-UE4SS_v3.0.1.zip',
    'UE4SS_v3x0y1.zip',
    'ue4ss_V3.0.1.ZIP',
    'UE4SS_v3.0.1-500-gabc.zip',
    'zCustomGameConfigs.zip',
    'DNA-1.2.0-StellarBlade.zip',
    'DNA--FF7Rebirth.zip',
    'DNA-1.0-FF7Rebirth.zip',
    'dna-9-ff7rebirth.zip.sig',
    'D:/Steam/steamapps/common/StellarBladeDemo',
    'D:/Steam/steamapps/common/StellarBlade',
    'c:/games/stellarbladedemo/x',
    '',
    'a',
    'ab,c#',
    'x\ny',
    'A_b-9 .Z',
];

describe('safePattern', () => {
    it('agrees with RegExp on every pattern the shipped configs use', () => {
        const patterns = shippedPatterns();
        expect(patterns.length).toBeGreaterThan(3);
        for (const source of patterns) {
            expect(patternProblem(source), source).toBeNull();
            for (const subject of SUBJECTS) expect(safePattern(source).test(subject), `${source} on ${subject}`).toBe(new RegExp(source, 'i').test(subject));
        }
    });

    it('agrees with RegExp across the syntax it takes', () => {
        const patterns = [
            '^DNA-.*\\.zip$',
            '^Loader-.*\\.zip$',
            'stellar',
            '^$',
            '^a?b*c+$',
            '(zip|7z)$',
            '^(?:UE4SS|DNA)[-_]v?\\d+(\\.\\d+){1,3}',
            '[^a-z0-9]',
            '^[\\w.-]+\\.(zip|ZIP)$',
            '\\s',
            '^.{3}$',
            '^.{2,}$',
            '^(ab|a)(c|bc)$',
            '(a*)*b',
            '(a|aa)+$',
            'x{2',
            'a|',
            '[a\\-z]',
            '[\\d-x]',
            '\\x41\\u005f',
            '^(.*?,?){3}#',
            '\\/common\\/[^/]+Demo$',
            '.',
            '$^',
        ];
        for (const source of patterns) {
            expect(patternProblem(source), source).toBeNull();
            for (const subject of [...SUBJECTS, 'abc', 'aab', 'abbc', 'ac', 'x{2', 'A_', 'a-z', '5-x']) {
                expect(safePattern(source).test(subject), `${source} on ${JSON.stringify(subject)}`).toBe(new RegExp(source, 'i').test(subject));
            }
        }
    });

    it('refuses what can not be matched in a bounded time, and what is not a pattern', () => {
        for (const [source, reason] of [
            ['(a)\\1', 'back-reference'],
            ['a(?=b)', 'look-ahead'],
            ['(?<!a)b', 'look-ahead'],
            ['(?<name>a)', 'named group'],
            ['\\bword', '\\b'],
            ['([', '"[" without a "]"'],
            ['(a', '"(" without a ")"'],
            ['a)', '")" without a "("'],
            ['*a', 'nothing to repeat'],
            ['a**', 'nothing to repeat'],
            ['a{3,1}', 'smaller'],
            ['a{2000}', 'repeats more than'],
            ['((a{30}){30}){30}', 'too complex'],
            ['(){1000}{1000}', 'nothing to repeat'],
            ['((){1000}){1000}', 'too complex'],
            ['\\p{L}', '\\p'],
            [`^${'x'.repeat(250)}$`, 'longer than'],
        ] as const) {
            expect(patternProblem(source), source).toContain(reason);
            expect(patternMatches(source, 'aaaa')).toBe(false);
        }
    });

    it('stays fast on patterns that stall a backtracking engine', () => {
        const stallers: [string, string][] = [
            ['^(.*?,?){18}#', ','.repeat(MAX_SUBJECT_LENGTH)],
            ['^(a+)+$', `${'a'.repeat(MAX_SUBJECT_LENGTH - 1)}!`],
            ['(a|aa)+$', `${'a'.repeat(MAX_SUBJECT_LENGTH - 1)}!`],
            ['^(.*)*x$', 'y'.repeat(MAX_SUBJECT_LENGTH)],
            [`${'.*'.repeat(60)}#`, 'y'.repeat(MAX_SUBJECT_LENGTH)],
            ['^(\\w+\\s?)*$', `${'word '.repeat(800)}!`],
            ['(.{0,20}){0,10}#', 'y'.repeat(MAX_SUBJECT_LENGTH)],
        ];
        for (const [source, subject] of stallers) {
            expect(patternProblem(source), source).toBeNull();
            const started = performance.now();
            expect(patternMatches(source, subject), source).toBe(false);
            expect(performance.now() - started, source).toBeLessThan(1000);
        }
    });

    it('matches nothing in a text longer than any real path', () => {
        expect(patternMatches('a', 'a'.repeat(MAX_SUBJECT_LENGTH))).toBe(true);
        expect(patternMatches('a', 'a'.repeat(MAX_SUBJECT_LENGTH + 1))).toBe(false);
    });
});

describe('wildcardMatches', () => {
    it('takes "*" for any run of characters, ignoring case, and everything else as itself', () => {
        expect(wildcardMatches('StellarBlade.*.json', 'stellarblade.1.2.JSON')).toBe(true);
        expect(wildcardMatches('StellarBlade.*.json', 'StellarBlade.json')).toBe(false);
        expect(wildcardMatches('*', 'anything')).toBe(true);
        expect(wildcardMatches('a*b*c', 'aXbYbZc')).toBe(true);
        expect(wildcardMatches('a*b*c', 'aXbYbZ')).toBe(false);
        expect(wildcardMatches('a.b', 'aXb')).toBe(false);
        expect(wildcardMatches('a+(b)[c]', 'a+(b)[c]')).toBe(true);
        expect(wildcardMatches('', '')).toBe(true);
        expect(wildcardMatches('**', '')).toBe(true);
    });

    it('stays fast on a pattern of many stars', () => {
        const started = performance.now();
        expect(wildcardMatches(`${'a*'.repeat(120)}b`, 'a'.repeat(255))).toBe(false);
        expect(performance.now() - started).toBeLessThan(500);
    });
});
