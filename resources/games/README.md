# Game configs

Every game UE Mod Hub manages has a game config: a folder with a `game.json` file in it (plus, if
you like, a `theme.css` and pictures). The app ships with none. You install configs other people
shared, or make your own, all without touching any code.

## Where the folders are

Your game configs live in the `games` folder in the app's data folder (the folder this README was
copied to). Settings → Manage Games → Game Configs has an **Open Folder** button. On Windows it is
usually `%APPDATA%\UE Mod Hub\games\` (development builds use `UE Mod Hub (dev)`).

- **Install a config** someone shared: **Install a Game Config** in Settings (or during setup) and
  pick its `.zip`, drop the `.zip` on that panel, or use **Mod manager download** on its Nexus Mods page.
- **Make a config**: **Make a Game Config**, pick the game's install folder; the app finds its
  layout, you name it and pick its mod loaders, then add pictures and colours with **Edit**.
- **Share a config you made**: **Export as Zip** saves its folder as a `.zip` you can upload to
  Nexus Mods or send to friends. (Only configs you made in the app can be exported.)
- By hand: make a folder as described below. After changing files by hand, press **Reload**
  (or restart the app).

A config `.zip` holds the `game.json` at its top or inside one folder, and nothing but `game.json`,
`theme.css`, `README.md` and webp/png/jpg pictures.

If a config has a mistake, the app tells you which file and field, keeps working, and skips that game.

## Adding a game

1. Make a folder named after the game's **key**: lower-case letters, digits and `-`, up to 40 characters, e.g. `my-cool-game`.
2. Put a `game.json` in it:

```json
{
    "name": "My Cool Game",
    "description": "A short line about the game.",
    "nexusSlug": "mycoolgame",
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
| `art` | no | Only for unusual file names: `{ "card": "key-art.png", "backgrounds": ["a.webp", "b.webp"] }`. Leave out to pick up `card.*` and `bg*.*` automatically. |
| `variants` | yes | `game`, `demo` and/or `server`, each with `platforms` and optional `modloaders`. |

Each platform (`steam`, `epic`, `xbox`) has:

- `projectRoot`: the Unreal project folder inside the install folder (the one with `Content/Paks`), e.g. `Pal`.
  One folder name: no `/` or `\`, and not `.` or `..`.
- `exe`: the game exe relative to the install folder, **without** `.exe`.
- `appId` (optional): the store app id (Steam app id).
- `pathPattern` (optional): a regular expression the install path must match (to tell a demo from the full game).
  See [Patterns](#patterns) for what it may contain.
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
| `enabled` | no | `false` stops the app offering the loader. It is only shown when its files are found installed (for example by hand), so its log and folder still work. Default `true`. |
| `parts` | no | Further downloads the loader needs for this game, installed after it (see [Loader parts](#loader-parts)). |

UE4SS also takes `stripArchiveRoot` (the archive has one wrapping folder to skip), `patches`
(`"path/in/install": "https://…"`, files overwritten after install) and `settings`
(`"Section.Key": value`, written to `UE4SS-settings.ini`).

A patch can also be written as an object, to check the download before it is placed:

```json
"patches": {
    "Game/Binaries/Win64/ue4ss/UE4SS_Signatures/GUObjectArray.lua": "https://example.com/GUObjectArray.lua",
    "Game/Binaries/Win64/ue4ss/UE4SS_Signatures/FName.lua": { "url": "https://example.com/FName.lua", "sha256": "<64 hex characters>" }
}
```

With `sha256` (the SHA-256 of the file, upper or lower case) a download that does not match is refused
and the whole loader install is rolled back. A patch download may be at most 10 MB.

A patch can go anywhere in the install folder except onto the app's own files there (`uemodhub.json`,
`uemodhub.journal.json`, `uemodhub.modloader.json`, `palhub.config.json` and the `uemodhub.backup` and
`uemodhub-backups` folders). A game file a patch replaces is saved first and put back when the loader
is uninstalled.

A source is one of:

```json
{ "type": "github", "repo": "owner/name", "tag": "v1.0", "asset": "^Loader-.*\\.zip$" }
{ "type": "nexus", "game": "site", "modId": 1234, "fileId": 5678 }
{ "type": "url", "url": "https://example.com/Loader.zip", "version": "1.0", "sha256": "<64 hex characters>" }
```

- `github`: a release file. Leave out `tag` for the latest release. `asset` is a regular expression
  (case-insensitive) on the file name; without it the first `.zip` is used. See [Patterns](#patterns).
- `nexus`: a file of a Nexus Mods page, `nexusmods.com/<game>/mods/<modId>` (modding tools are under `site`).
  Leave out `fileId` for the newest main file. Direct downloads need Nexus Premium; everyone else gets
  a prompt to use the page's **Mod manager download** button, which hands the file to the app.
  Put a `github` or `url` source after it as a fallback.
- `url`: a fixed https link. `version` is the label shown in the app (default: the file name).
  `sha256` is optional: the SHA-256 of the archive (64 hex characters). When it is there, a download that
  does not match is refused and nothing is installed, so a link that later serves another file cannot
  slip one in. A loader download may be at most 512 MB.

A config decides what the app downloads, which game files a loader install replaces and which UE4SS
settings it sets. When someone installs a shared config, the app lists every loader source, every patch
(its path and where the file comes from: the owner and repository for a file on GitHub, the whole link
otherwise), every setting with its value, the program each edition starts and the game folders its own
install rules put mod files in, and asks first. When the
config would replace one that is already installed, it names that one too: an archive replaces the
config of its folder's name, whatever name its `game.json` gives the game.

A `settings` value that is a path must stay inside the game folder: a drive or rooted path
(`C:\…`, `\\server\…`, `/…`) or one with `..` is refused, and so is the whole config.

#### Patterns

`pathPattern` and a `github` source's `asset` are regular expressions, at most 200 characters, matched
ignoring case. The app matches them itself rather than handing them to the JavaScript engine, so a
pattern can never make it hang. The usual syntax works: plain text, `.`, `[a-z]`, `\d` `\w` `\s`,
groups `( )` and `(?: )`, `|`, `^`, `$`, and `*` `+` `?` `{n}` `{n,}` `{n,m}`. Not supported, and
refused when the config loads: back-references (`\1`), look-ahead and look-behind (`(?=…)`, `(?<=…)`),
named groups, `\b`, and patterns that repeat a group so often they would need more than a thousand steps
(`((a{30}){30}){30}`).

To switch a loader off without deleting its entry, set `"enabled": false`; set it back to `true`
(or remove the line) and reload the game configs to offer it again. The Stellar Blade and
Final Fantasy VII Rebirth configs list DNA:UE this way until its downloads are published; a DNA install
made by hand is still picked up and shown.

### Loader parts

Some loaders need more than one download to work for a game. DNA:UE, for example, is one core tool
(on Nexus Mods' Modding Tools section) plus a profile for each game (on that game's own Nexus Mods
page). List the extra downloads as `parts`; the app installs the loader, then each part, as one job.

```json
"dna": {
    "sources": [{ "type": "nexus", "game": "site", "modId": 1111 }],
    "parts": [
        {
            "id": "profile",
            "name": "Stellar Blade profile",
            "sources": [{ "type": "nexus", "game": "stellarblade", "modId": 2222 }],
            "detect": "DNA/Profiles/StellarBlade.*.json"
        }
    ]
}
```

(The mod ids above are examples: use the real pages.)

| Field | Required | What it is |
| --- | --- | --- |
| `id` | yes | Short lowercase id, unique within the loader, e.g. `profile`. |
| `name` | yes | Shown in the app, e.g. "Stellar Blade profile". |
| `source` or `sources` | yes | Where to download the part, like a loader's. |
| `detect` | no | A file that shows the part is there, relative to the project folder. `*` may be used in the file name. Without it, only a part the app installed counts. |

- With Nexus Premium every download happens directly. Otherwise each Nexus page needs its own
  **Mod manager download** click: the app installs what it can, and shows each part still missing with
  a button to its page. A link from a part's page installs just that part.
- A part's archive is placed like the loader's (for DNA, its `DNA` folder goes beside `Binaries` and
  `Content`), and it is removed when the loader is uninstalled.

Unknown fields are rejected, so typos are caught.

### Install rules

Without any configuration, the app already knows where Unreal mods go: pak mods into `~mods`
(or `LogicMods` when the pak holds a `ModActor`), UE4SS mods into `Mods/`, DNA:UE mods into
`DNA/Mods` or `DNA/Patches`, and archives packed from the game's own folders (`Content/`,
`Binaries/`, `<project>/`…) where they say. Most games need nothing more.

For a game whose mods use an unusual layout, add an `install` block. Its rules are tried before
the built-in ones:

```json
"install": {
    "junk": ["**/*.bak"],
    "roots": { "ModsContent": "pakMods" },
    "units": [
        { "id": "framework-mod", "markerFolder": ["raw", "blueprints"], "to": "ue4ssMods", "sub": "MyFramework/mods", "needs": "myframework" }
    ],
    "files": [
        { "id": "proxy-dlls", "ext": ["dll"], "to": "binaries", "flatten": true }
    ],
    "frameworks": {
        "myframework": { "name": "My Framework", "nexusModId": 1234, "providedBy": [{ "in": "ue4ssMods", "path": "MyFramework/dlls/main.dll" }] }
    }
}
```

| Field | What it is |
| --- | --- |
| `junk` | Patterns for files that are never installed. `**` matches any folders, `*` any part of a name, `?` one character. Case doesn't matter. |
| `roots` | Folder names that, at the top of an archive, mean "this goes into a target", e.g. `{ "ModsContent": "pakMods" }`. |
| `units` | Mod folders installed as a whole. The folder holding one of the `marker` files (or one of the `markerFolder` folders) goes to `<target>/<sub>/<folder name>/`. Optional `anyExt` / `onlyExt` lists limit which folders count. |
| `files` | Loose files sent to a target by `ext` (extensions) and/or `match` (a pattern). Optional: `fact` (`"logicModMarker"`: only when a pak holds a `ModActor`), `besidePak`, `nonEmpty`, `sub` (a sub-folder of the target), `flatten` (drop the archive's folders). |
| `targetNeeds` | What files in a target need, replacing the built-in "UE4SS mods and LogicMods need `ue4ss`, DNA folders need `dna`". `null` means nothing. |
| `frameworks` | Mods other mods depend on. `providedBy` should name one of the framework's own files, since the mods that use it may create its folder. |

Targets are `gameRoot`, `projectRoot`, `binaries`, `content`, `paks`, `pakMods`, `logicMods`,
`ue4ssMods`, `dnaMods`, `dnaPatches`, `movies` and `splash`. Rules name a target and a plain
sub-folder, never a raw path, so a rule can't send files outside the game folder.

A rule's `needs` is `"ue4ss"`, `"dna"` or a key of `frameworks`. When a mod needs something
that isn't installed, the app warns before installing (and in the install log). The install
preview shows which rule placed each file: yours appear as `game:<id>`.

## Changing a game config

Edit it in the app (**Edit** in Settings), or change its files by hand and press **Reload**.
The editor only changes the fields it shows; everything else in `game.json` stays as it is.
Dropping in a `card.*` replaces the card; any `bg*.*` files are the backgrounds.

## Art

Images must be `webp`, `png`, `jpg` or `jpeg`, at most 12 MB each, directly in the game's folder.

- `card.webp`: key art for the game card, around **1280 × 720** (16:9).
- `bg1.webp`, `bg2.webp`, …: backgrounds, around **1920 × 1080** or larger. Up to 9.

WebP keeps the app small; most image editors can export it.

## Theme file

Each game's colours live in its folder as `theme.css`. The app lists every installed game config that has
one under **Settings → Customization → Theme**, and **Match my game** uses the active game's. A game without a
`theme.css` uses the app's own Mod Hub theme. (`defaultTheme` in older configs is ignored.)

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
