/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/logger.test.ts
* 
* Tests for the file logger, including echo, debug filtering and log size rotation.
* 
*/
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from './logger';

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uemh-log-'));
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('createLogger', () => {
    it('writes lines at once and redacts secrets', () => {
        const file = join(dir, 'app.log');
        createLogger(file, { echo: false }).child('net').info('GET https://x/y?key=abc&id=1');
        expect(readFileSync(file, 'utf8')).toMatch(/INFO {2}\[net\] GET https:\/\/x\/y\?key=\*\*\*&id=1\n$/);
    });

    it('skips debug lines when asked to', () => {
        const file = join(dir, 'app.log');
        const logger = createLogger(file, { echo: false, debug: false });
        logger.debug('hidden');
        logger.info('shown');
        expect(readFileSync(file, 'utf8')).not.toContain('hidden');
    });

    it('keeps the log of the run before, and only that one', () => {
        const file = join(dir, 'app.log');
        // each run ends (its file is released) before the next starts
        const run = (line: string): void => {
            const logger = createLogger(file, { echo: false });
            logger.info(line);
            logger.close();
        };
        run('run one crashed');
        run('run two');
        expect(readFileSync(`${file}.previous`, 'utf8')).toContain('run one crashed');
        expect(readFileSync(file, 'utf8')).not.toContain('run one');
        run('run three');
        expect(readFileSync(`${file}.previous`, 'utf8')).toContain('run two');
        expect(readFileSync(`${file}.previous`, 'utf8')).not.toContain('run one');
        expect(readFileSync(file, 'utf8')).toContain('run three');
    });

    it('keeps the last run and writes on after it when it cannot be moved aside', () => {
        const file = join(dir, 'app.log');
        const first = createLogger(file, { echo: false });
        first.info('run one crashed');
        first.close();
        // something in the way that a rename cannot replace
        mkdirSync(join(`${file}.previous`, 'in-the-way'), { recursive: true });
        const second = createLogger(file, { echo: false });
        second.info('run two');
        second.close();
        const text = readFileSync(file, 'utf8');
        expect(text).toContain('run one crashed');
        expect(text.indexOf('run two')).toBeGreaterThan(text.indexOf('run one crashed'));
    });

    it('loses nothing when a full log cannot be rotated', () => {
        const file = join(dir, 'app.log');
        mkdirSync(join(`${file}.1`, 'in-the-way'), { recursive: true });
        const logger = createLogger(file, { echo: false, maxBytes: 200 });
        for (let i = 0; i < 10; i++) logger.info(`line ${i} ${'x'.repeat(40)}`);
        logger.close();
        const text = readFileSync(file, 'utf8');
        for (let i = 0; i < 10; i++) expect(text).toContain(`line ${i} `);
    });

    it('rotates the file once it passes the size cap', () => {
        const file = join(dir, 'app.log');
        const logger = createLogger(file, { echo: false, maxBytes: 200 });
        for (let i = 0; i < 10; i++) logger.info(`line ${i} ${'x'.repeat(40)}`);
        expect(readFileSync(file, 'utf8').length).toBeLessThanOrEqual(200);
        expect(readFileSync(`${file}.1`, 'utf8')).toContain('line');
        expect(readFileSync(file, 'utf8')).toContain('line 9');
    });
});
