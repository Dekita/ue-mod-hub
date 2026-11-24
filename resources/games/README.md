# Game configs

Every game UE Mod Hub supports is a folder with a `game.json` file in it. You can add a game,
change an existing one, or give a game your own art and colours, all without touching any code.

## Where the folders are

- **Built-in games** ship with the app (`resources/games/` in the source, `<install folder>/resources/games/` when installed).
  Don't edit these; updates replace them.
- **Your games** go in the `games` folder in the app's data folder (the folder this README was copied to).
  Settings has a button that opens it. On Windows it is usually `%APPDATA%\UE Mod Hub\games\`
  (development builds use `UE Mod Hub (dev)`).

After changing anything, press **Settings → Reload game configs** (or restart the app).
If a config has a mistake, the app tells you which file and field, keeps working, and skips that game.

## Adding a game

1. Make a folder named after the game's **key**: lower-case letters, digits and `-`, up to 40 characters, e.g. `my-cool-game`.
2. Put a `game.json` in it:

```json
{
    "$schema": "../game.schema.json",
    "name": "My Cool Game",
    "description": "A short line about the game.",
    "nexusSlug": "mycoolgame",
    "defaultTheme": "dark",
    "variants": {
        "game": {
            "platforms": {
                "steam": { "appId": "1234560", "projectRoot": "MyCoolGame", "exe": "MyCoolGame" }
            },
            "modloaders": {
                "ue4ss": {
                    "required": false,
                    "source": { "type": "github", "repo": "UE4SS-RE/RE-UE4SS", "tag": "v3.0.1", "asset": "^UE4SS_v3\\.0\\.1\\.zip$" }
                }
            }
        }
    }
}
```

The `$schema` line gives you completion and checks in editors such as VS Code.

### Fields

| Field | Required | What it is |
| --- | --- | --- |
| `name` | yes | Display name. |
| `description` | no | Short blurb for the Play page. |
| `nexusSlug` | no | The Nexus Mods game domain: `nexusmods.com/<slug>`. |
| `appNexusModId` | no | Nexus mod id of UE Mod Hub's own page for this game. |
| `defaultTheme` | no | Built-in theme id used by "Match my game" when there is no `theme.css` (e.g. `pals`, `ff7`, `dark`). |
| `art` | no | Only for unusual file names: `{ "card": "key-art.png", "backgrounds": ["a.webp", "b.webp"] }`. Leave out to pick up `card.*` and `bg*.*` automatically. |
| `variants` | yes | `game`, `demo` and/or `server`, each with `platforms` and optional `modloaders`. |

Each platform (`steam`, `epic`, `xbox`) has:

- `projectRoot`: the Unreal project folder inside the install folder (the one with `Content/Paks`), e.g. `Pal`.
- `exe`: the game exe relative to the install folder, **without** `.exe`.
- `appId` (optional): the store app id (Steam app id).
- `pathPattern` (optional): a regular expression the install path must match (to tell a demo from the full game).
- `launchViaStore` (optional): launch through Steam instead of the exe (needs `appId`).

### Mod loaders

`modloaders` lists the loaders a variant supports, keyed by loader, in the order the app should offer them:

- `ue4ss`: [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS), installed into the game's `Binaries/Win64` folder.
- `dna`: DNA:UE, installed into the project folder (`version.dll` beside the exe, `DNA/` beside `Binaries` and `Content`).

Every loader entry has:

| Field | Required | What it is |
| --- | --- | --- |
| `source` or `sources` | yes | Where to download it: one source, or a list tried in order until one works. |
| `required` | no | `true` when mods for this game generally need the loader (the app warns while it is missing). Default `false`. |
| `enabled` | no | `false` hides the loader from the app completely: it is not offered and not shown. Default `true`. |

UE4SS also takes `stripArchiveRoot` (the archive has one wrapping folder to skip), `patches`
(`"path/in/install": "https://…"`, files overwritten after install) and `settings`
(`"Section.Key": value`, written to `UE4SS-settings.ini`).

A source is one of:

```json
{ "type": "github", "repo": "owner/name", "tag": "v1.0", "asset": "^Loader-.*\\.zip$" }
{ "type": "nexus", "game": "site", "modId": 1234, "fileId": 5678 }
{ "type": "url", "url": "https://example.com/Loader.zip", "version": "1.0" }
```

- `github`: a release file. Leave out `tag` for the latest release. `asset` is a regular expression
  (case-insensitive) on the file name; without it the first `.zip` is used.
- `nexus`: a file of a Nexus Mods page, `nexusmods.com/<game>/mods/<modId>` (modding tools are under `site`).
  Leave out `fileId` for the newest main file. Direct downloads need Nexus Premium; everyone else gets
  a prompt to use the page's **Mod manager download** button, which hands the file to the app.
  Put a `github` or `url` source after it as a fallback.
- `url`: a fixed https link. `version` is the label shown in the app (default: the file name).

To switch a loader off without deleting its entry, set `"enabled": false`; set it back to `true`
(or remove the line) and reload the game configs to offer it again. The built-in Stellar Blade and
Final Fantasy VII Rebirth configs list DNA:UE this way until its downloads are published.

Unknown fields are rejected, so typos are caught.

`game.schema.json` is generated from the app's source (`src/main/games/catalog/schema.ts`) with
`yarn gen:schema`; don't edit it by hand.

## Changing a built-in game

Make a folder in **your** games folder with the same key (e.g. `palworld`):

- With a `game.json`: it **replaces** the built-in definition. Copy the built-in one and edit it.
- Without a `game.json`: only your art and `theme.css` are used; the built-in definition stays.

Art and theme files you don't provide fall back to the built-in ones, file by file.
Dropping in a `card.*` replaces the card; dropping in any `bg*.*` files replaces the backgrounds.

## Art

Images must be `webp`, `png`, `jpg` or `jpeg`, at most 12 MB each, directly in the game's folder.

- `card.webp`: key art for the game card, around **1280 × 720** (16:9).
- `bg1.webp`, `bg2.webp`, …: backgrounds, around **1920 × 1080** or larger. Up to 9.

WebP keeps the app small; most image editors can export it.

## Theme file

`theme.css` uses the same variables as the app's classic themes. Only plain colours are read:
`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(…)`, `rgba(…)`, `hsl(…)`, `hsla(…)` with numbers. Anything else
(`var(…)`, `url(…)`, names like `red`) is ignored.

```css
:root {
    --dek-body-color: #050a1e;
    --dek-text-color: #f3f4f3;
    --dek-card-body-color: #0b1230;
    --dek-modal-body-color: #0d1538;
    --dek-primary-normal: #3b72c2;
    --dek-secondary-normal: #77a3f9;
    --dek-success-normal: #43883a;
    --dek-warning-normal: #bc8220;
    --dek-danger-normal: #852c38;
    --dek-info-normal: rgb(72, 67, 132);
}
```
