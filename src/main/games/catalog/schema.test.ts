import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_GAMES_DIR } from '../testing/builtin-catalog';
import { describeIssues, gameConfigJsonSchema, gameConfigJsonSchemaText, gameConfigSchema, toVariants } from './schema';

const SCHEMA_FILE = join(BUILTIN_GAMES_DIR, 'game.schema.json');

const base = (modloaders: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'Foo',
    variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloaders } },
    ...extra,
});

function problems(config: unknown): string[] {
    const parsed = gameConfigSchema.safeParse(config);
    return parsed.success ? [] : describeIssues(parsed.error);
}

describe('game.schema.json', () => {
    it('game.schema.json is generated from the zod schema (UPDATE_SCHEMA=1 rewrites it)', () => {
        const generated = gameConfigJsonSchemaText();
        if (process.env['UPDATE_SCHEMA'] === '1') writeFileSync(SCHEMA_FILE, generated, 'utf8');
        const current = readFileSync(SCHEMA_FILE, 'utf8').replace(/\r\n/g, '\n');
        expect(current, 'resources/games/game.schema.json is out of date: run `yarn gen:schema`').toBe(generated);
    });

    it('carries the descriptions and rejects unknown fields', () => {
        const schema = gameConfigJsonSchema() as {
            $schema: string;
            additionalProperties: boolean;
            properties: Record<string, { description?: string; $ref?: string }>;
        };
        expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
        expect(schema.additionalProperties).toBe(false);
        expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(gameConfigSchema.shape).sort());
        // shared pieces are emitted once and referenced; their description then sits on the definition
        for (const [key, value] of Object.entries(schema.properties)) expect(value.description ?? value.$ref, key).toBeTruthy();
        const text = gameConfigJsonSchemaText();
        for (const word of ['modloaders', 'ue4ss', 'dna', 'sources', 'enabled', 'stripArchiveRoot', 'github', 'nexus', 'fileId']) expect(text).toContain(`"${word}"`);
        expect(text).not.toContain('"hidden"');
        expect(text).not.toContain('"theme"');
    });
});

describe('modloaders config', () => {
    it('accepts one source or an ordered list, with UE4SS options', () => {
        const config = base({
            dna: { required: true, sources: [{ type: 'nexus', game: 'site', modId: 42 }, { type: 'github', repo: 'owner/dna' }] },
            ue4ss: { source: { type: 'url', url: 'https://example.com/UE4SS.zip', version: '3.1' }, stripArchiveRoot: true, settings: { 'General.X': 1 } },
        });
        const parsed = gameConfigSchema.parse(config);
        // Loaders keep the order the file lists them in, not the schema's.
        expect(toVariants(parsed, config).game!.modloaders).toEqual([
            {
                kind: 'dna',
                required: true,
                sources: [
                    { type: 'nexus', game: 'site', modId: 42 },
                    { type: 'github', repo: 'owner/dna' },
                ],
                patches: {},
                settings: {},
            },
            {
                kind: 'ue4ss',
                required: false,
                sources: [{ type: 'url', url: 'https://example.com/UE4SS.zip', version: '3.1' }],
                stripArchiveRoot: true,
                patches: {},
                settings: { 'General.X': 1 },
            },
        ]);
    });

    it('drops loaders with enabled: false', () => {
        const config = base({ ue4ss: { enabled: true, source: { type: 'github', repo: 'a/b' } }, dna: { enabled: false, source: { type: 'github', repo: 'a/c' } } });
        expect(toVariants(gameConfigSchema.parse(config), config).game!.modloaders.map((s) => s.kind)).toEqual(['ue4ss']);
        expect(toVariants(gameConfigSchema.parse(base(undefined))).game!.modloaders).toEqual([]);
    });

    it.each([
        [{ ue4ss: { required: true } }, 'variants.game.modloaders.ue4ss.source: needs a source (or a sources list)'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, sources: [{ type: 'url', url: 'https://a/b.zip' }] } }, 'use either source or sources, not both'],
        [{ ue4ss: { sources: [] } }, 'variants.game.modloaders.ue4ss.sources: needs at least one source'],
        [{ ue4ss: { source: { type: 'gitlab', repo: 'a/b' } } }, 'variants.game.modloaders.ue4ss.source.type: must be "github", "nexus" or "url"'],
        [{ ue4ss: { source: { type: 'github', repo: 'just-a-name' } } }, 'source.repo: must be "owner/name"'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: '([' } } }, 'source.asset: must be a valid regular expression'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', asset: `^${'x'.repeat(250)}$` } } }, 'source.asset: must be at most 200 characters'],
        [{ ue4ss: { source: { type: 'url', url: 'http://a/b.zip' } } }, 'source.url: must be an https:// link'],
        [{ ue4ss: { source: { type: 'nexus', game: 'Not A Slug', modId: 1 } } }, 'source.game: must be a Nexus Mods game domain'],
        [{ ue4ss: { source: { type: 'nexus', game: 'site', modId: 0 } } }, 'source.modId:'],
        [{ ue4ss: { source: { type: 'github', repo: 'a/b', extra: 1 } } }, 'variants.game.modloaders.ue4ss.source: unknown field "extra"'],
        [{ dna: { source: { type: 'github', repo: 'a/b' }, settings: {} } }, 'variants.game.modloaders.dna: unknown field "settings"'],
        [{ ue4sss: {} }, 'variants.game.modloaders: unknown field "ue4sss"'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, patches: { 'x.lua': 'http://e.com/x' } } }, 'must be an https:// link'],
        [{ ue4ss: { source: { type: 'url', url: 'https://a/b.zip' }, patches: { '../x.lua': 'https://e.com/x' } } }, 'patch paths must be relative to the install folder'],
    ])('rejects %j', (modloaders, message) => {
        expect(problems(base(modloaders)).join('\n')).toContain(message);
    });

    it('no longer accepts the old modloader block, hidden or theme', () => {
        const old = { name: 'Foo', hidden: true, theme: 'theme.css', variants: { game: { platforms: { steam: { projectRoot: 'Foo', exe: 'Foo' } }, modloader: { channel: 'stable' } } } };
        expect(problems(old).sort()).toEqual(['(top level): unknown fields "hidden", "theme"', 'variants.game: unknown field "modloader"']);
    });
});
