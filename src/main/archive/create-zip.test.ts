import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createZip, list7z } from './sevenzip';

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('createZip', () => {
    it('zips the named files at the top of a new zip, and nothing else', async () => {
        dir = mkdtempSync(join(tmpdir(), 'umh-zip-'));
        writeFileSync(join(dir, 'game.json'), '{"name":"X"}');
        writeFileSync(join(dir, 'card.webp'), 'img');
        writeFileSync(join(dir, 'secret.txt'), 'no');
        const zip = join(dir, 'out.zip');
        await createZip(zip, dir, ['game.json', 'card.webp']);
        const names = (await list7z(zip, 'zip')).map((e) => e.path).sort();
        expect(names).toEqual(['card.webp', 'game.json']);
    });

    it('refuses wildcards, paths and switches', async () => {
        dir = mkdtempSync(join(tmpdir(), 'umh-zip-'));
        await expect(createZip(join(dir, 'a.zip'), dir, ['*.json'])).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(createZip(join(dir, 'a.zip'), dir, ['../x'])).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(createZip(join(dir, 'a.zip'), dir, ['-r'])).rejects.toMatchObject({ code: 'INVALID_ARGS' });
        await expect(createZip(join(dir, 'a.zip'), dir, [])).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    });
});
