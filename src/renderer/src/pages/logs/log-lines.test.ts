/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/logs/log-lines.test.ts
* 
* Tests for log line parsing, covering level detection for app and UE4SS log formats.
* 
*/
import { describe, expect, it } from 'vitest';
import { MAX_LINES, detectLevel, filterLines, parseLog } from './log-lines';

describe('log lines', () => {
    it('detects levels for app and UE4SS formats', () => {
        expect(detectLevel('2025-01-01T00:00:00.000Z ERROR [mods] boom')).toBe('error');
        expect(detectLevel('2025-01-01T00:00:00.000Z WARN  [mods] hmm')).toBe('warn');
        expect(detectLevel('2025-01-01T00:00:00.000Z DEBUG [mods] x')).toBe('debug');
        expect(detectLevel('[2025-11-23 18:02:11.701] Warning: Could not find')).toBe('warn');
        expect(detectLevel('[2025-11-23 18:02:12.350] Error: [Lua] nil value')).toBe('error');
        expect(detectLevel('[2025-11-23] Starting Lua mod')).toBe('info');
    });

    it('caps very large logs', () => {
        const text = Array.from({ length: MAX_LINES + 500 }, (_, i) => `line ${i}`).join('\n');
        const { lines, dropped } = parseLog(text);
        expect(lines.length).toBe(MAX_LINES);
        expect(dropped).toBe(500);
        expect(lines[0]!.n).toBe(501);
    });

    it('filters by text and minimum level', () => {
        const { lines } = parseLog('a INFO x hello\na WARN y\na ERROR z hello');
        expect(filterLines(lines, 'hello', 'all').length).toBe(2);
        expect(filterLines(lines, '', 'warn').length).toBe(2);
        expect(filterLines(lines, 'hello', 'error').length).toBe(1);
    });
});
