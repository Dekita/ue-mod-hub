# UE Mod Hub · "Remastered" design language

The original app's layout and character, polished. Spec: `design/direction-a/*` (a.css + mockups).
Kit: `@/components/ui`, shell: `@/components/shell`, game helpers: `@/components/game`.

## Tokens (Tailwind utilities: `bg-panel`, `border-edge`, `text-acc-text`…)
| token | use |
|---|---|
| `body` | window background behind the art |
| `text` / `heading` / `muted` | body copy (≥7:1) / titles, block labels (white on dark themes) / secondary copy |
| `panel` / `card` | big panels and dialogs / cards in grids, default blocks |
| `edge` / `edge2` | the 3px borders / dark outer line and block ledges |
| `inset` | fields, segmented strips, read-only wells |
| `nav` | nav/footer strip (used translucent) |
| `bar` + `on-bar` | title bar, "Select Active Game" bar, update strip |
| `pri`, `pri-hi`, `on-pri` | primary block, active tab cell, menu highlight / meters |
| `acc`, `acc-hi`, `acc-lo`, `on-acc` | THE accent block (launch, install, join) + its ledge |
| `acc-text` | emphasised text: active nav link, `<em>` in facts, links, focus rings |
| `name` | mod / server names on cards |
| `success|warning|danger|info` (+`-ink`, `on-`) | states only. `-ink` is the text colour |
Older names (`surface-*`, `fg*`, `line*`, `primary*`, `focus`) still resolve; don't use them in new code.
Themes: `theme/derive.ts` maps a classic `--dek-*` theme onto these (with the text-contrast safety net).
`scripts/generate-themes.mjs` runs it over `scripts/theme-sources/*.css` (re-run after edits); at runtime it
turns a game's own theme file (`GameDefinition.themeVars`) into its "Match my game" theme.
"Match my game" = the game's theme file → its `defaultThemeId` → `modhub`. Apply themes with
`applyTheme(resolveTheme(id, definition))`: it writes `:root` directly (no React), so pickers feel instant.

## Game art
Card art and backdrops come only from the catalog (`useGameDefinition(key).art`), never bundled paths.
`GameArt` falls back to a plain card-coloured tile with the name (initials on tiny thumbs). Backdrop ids
are `active:<n>` / `<gameKey>:<n>` → `art.backgrounds[n-1]`. Small previews of big images use `ArtThumb`
(decoded once, scaled to 320px, drawn on a canvas); never show dozens of full-size `<img>` tiles.

## Type
Dekita brand kit (self-hosted, OFL): **Lexend** for everything, 15px body (`text-base`), `text-sm` 13,
`text-xs` 12. Lexend gets heavy fast, so weights are remapped one step lighter: `font-medium` 500 (labels),
`font-semibold`/`font-bold` 600, `font-extrabold` 700 (titles, block titles), `font-black` 800 (display).
Heading levels and sizes are in **Sizes** below.
**Lexend Zetta 800** (`umh-brand`) only for brand moments: the app name in the title bar and on About.
It is very wide: keep it to short uppercase words and tune size per place; headings that hold a game
name (Play) stay Lexend 800.

**Fonts are a setting** (Settings → Look & Feel → Fonts; `shared/fonts.ts`, `theme/fonts.ts`). Never name a
font family in a component: use `font-sans` (= `--font-text`, everything) or `umh-brand` (= `--font-heading`).
- Text font: Lexend (default); bundled Source Sans 3 (the original app's font), Lexend Deca, Atkinson Hyperlegible
  and Nunito (`public/fonts/<id>`, Fontsource builds of Google Fonts, OFL, latin + latin-ext, 400–900); System
  default; the common families found on the PC (Segoe UI, Arial, Verdana, Tahoma, Trebuchet MS, Georgia,
  Consolas; missing ones are hidden); or a custom installed family. A new bundled font = its woff2 files +
  `@font-face` rules in styles.css + a `FONT_PRESETS` entry with `bundled: true`.
- Weights follow the text font: the Lexend family keeps the lighter scale (bold 600, extrabold 700, black 800),
  every other font gets 700 / 800 / 900 (`--fw-*`; kit CSS uses `var(--fw-extrabold)` etc., never a raw 700/800).
- Heading font: Lexend Zetta (default), "Same as text font", Lexend, the same list, or custom. Lexend Zetta is
  headings-only (it ships one 800 weight).
- **Decision: the heading font is for the brand moments only.** Page, panel, dialog and card headings follow
  the *text* font: they hold game and mod names, so a display face there would be unreadable or overflow
  (Zetta is ~1.6× wider), and the defaults must keep today's look.
- Every stack ends with the bundled font, so a missing family falls back to Lexend (Lexend Zetta for headings).
  Custom names are validated (letters, digits, spaces, `-`, `_`, ≤60) and emitted quoted; the CSP stays `font-src 'self'`.
- Text size Small / Normal / Large sets the root size to 15 / 16 / 17px: type and spacing are rem, control
  heights stay px (Sizes). Layouts must survive Verdana + Large at 960×600: no fixed widths on things with
  text, strip cells never shrink below their label, rows of four blocks drop to 2×2 (`@container`, rem breakpoint).
- Applied like themes: CSS variables on `:root` at once, saved after the paint, cached in localStorage so the
  first paint already uses them.

## Sizes
One measurement per element kind. Sizes live in the kit (`styles.css` `umh-*` classes and `components/ui`);
pages never set `h-`, `py-`, `text-`, `rounded-` or `border-` on a kit component.

| element | size | height | padding (x) | type |
|---|---|---|---|---|
| Block button | `lg` | 78 | 20 | title 18/700 + subtitle 13/400 — the launch block only |
| | `md` (default) | 64 | 16 | title 16/700 + subtitle 13/400 — page action rows, dialog footers, empty states |
| | `sm` | 46 | 18 | title 15/600, one line — toolbars, beside a field |
| | `xs` | 34 | 12 | title 13/600, one line — rows inside cards/lists, compact toolbars |
| Field (`Input`, `SearchInput`, `Select`) | `md` | 46 (= `sm` block) | 14 | 15/400 |
| | `sm` | 34 (= `xs` block) | 12 | 13/400 |
| Segmented strip (`SegTabs`, `TabsList`) | `md` | 46 | 10 per cell | 15 (active 600) |
| | `sm` | 34 | 10 per cell | 13 |
| `IconButton` | block `md` / `sm` | 46 / 34 | square | ghost: `md` 36 (= dialog ✕), `sm` 34, `xs` 28 (inside a field) |
| `Switch` | `md` / `sm` | 30 / 24 | | `md` in setting rows, `sm` on cards and compact toolbars |
| Text link (`Button variant="link"`) | | | | 13/600 accent, underline on hover |

Only `lg`/`md` blocks take a subtitle (the types enforce it). Blocks in one row share a size: a toolbar is
`sm` blocks + `md` fields + `md` strips (all 46), a compact toolbar is `xs` + `sm` + `sm` (all 34). A dialog
footer is all `md` when any block has a subtitle, else all `sm`; footer blocks are ≥150px wide, empty-state
blocks ≥220px (the kit sets both). Variants by meaning: `accent` = the screen's main action (one per screen,
also the CTA of an empty state), `danger` = destructive, `primary` = toolbar emphasis (Find, Refresh, Add Game,
Add Mod From Zip, Preview), `default` = everything else (Cancel and Close included), `ghost` = low-emphasis row action.

| text | class | size |
|---|---|---|
| Display title (Play, onboarding, empty Play) | `Heading` / `umh-h1` | 36/800, eases to 28 on narrow windows |
| Page title (`PageHeader`) | `umh-h1 umh-h1-page` | 28/800 |
| Dialog title | `umh-h-dialog` | 23/700 |
| Section title (panels) | `Heading level={2}` / `umh-h2` | 20/700 |
| Sub-section, card title | `umh-h3` (+ `text-name` on mod/server cards) | 16/700 |
| Group label ("Game themes") | `umh-label` | 13/600 muted |
| Facts line | `Facts` (`size="sm"` on cards) | 14 (13 on cards), parts joined by "  ·  " |
| Brand (title bar, About) | `umh-brand` | Lexend Zetta 800, sized per place |

| surface | size |
|---|---|
| Panel padding | `Panel padding=`: `md` 20 (text, settings, forms) · `frame` 10 (framed art, the log well) · `row` 12/12/12/20 (one-line notice + block) · `none` (EmptyState, lists) |
| Panel / card / bar radius | 10, 3px border; blocks, fields, strips 8 (xs blocks 7); frames 8 |
| Card | 6px art inset, 12px text padding, `umh-h3` title, `Facts size="sm"`, flag strip 13/700 |
| Dialog | `size`: `sm` 460 · `md` 580 · `lg` 800. Header 18/22 padding with `umh-h-dialog` + facts line, body 16/22, footer 12/10 above a 3px rule |
| Empty / error state | `EmptyState` / `ErrorState`: `xl` title, muted line, block button(s); `size="sm"` inside cards and dialogs |
| Page | `Page`: 28 top, 80 sides (32 under 1200px), 20 between stacked blocks, max 1280 |
| Gaps | 22 between cards and between page-level block rows · 12 inside toolbars, dialog footers and panel button rows · 20 between panel sections |

Copy: block titles, strip cells, page/section/dialog titles in **Title Case** ("Open Game Folder", "Needs Attention");
block subtitles in sentence case ending in "!" ("Peek behind the curtain!"); group labels, field labels,
toasts and body copy in sentence case. Quoted Nexus UI keeps its own casing: “Mod Manager Download”.

## Kit
- `BlockButton title subtitle? variant=default|accent|primary|danger|ghost size=lg|md|sm|xs loading` — the pressable block; `BlockLink` is the same block as a router link (every block that goes to another screen).
- `Button` / `IconButton` — older API, same block look (Button drops `icon` when it has a label; `variant="link"` is the text link). `CloseButton` = modal ✕, `CrossIcon` the one ✕ glyph.
- `Panel padding`, `Card` (variant default=panel, raised=card, inset), `CardHeader/Body/Footer` — chunky surfaces.
- `Bar` — tinted bar row. `Inset` — dark well. `Frame` / `FrameBox` — double-framed image/content.
- `Heading level=1|2`, `Rule` (3px divider), `Facts parts={[{em:'17 mods'},' ready to go', …]}` — the "a · b · c" line.
- `Tabs/TabsList/TabsTrigger/TabsContent` and `SegTabs` — the segmented strip (`adornment` → "Installed · 17").
- `Input`, `SearchInput` (the one search field: magnifier, ✕ to clear, Esc clears), `Textarea`, `Select`, `Field`, `SettingRow` (text left, control right), `Switch`, `Checkbox`, `Slider`.
- `Dialog title description footer media size=sm|md|lg` — the mockup modal; footer takes BlockButtons (see Sizes).
- `confirm({...})`, `toast.success/error/…`, `DropdownMenu*`, `Caret`, `ProgressBar`, `Spinner`, `Skeleton`,
  `EmptyState` / `ErrorState` (plain text + a block button), `Badge tone variant=text|flag` (coloured text or square flag), `ScrollArea`, `Tooltip` (icon-only controls).
- Mod loaders (UE4SS, DNA): names, summaries ("UE4SS v3.1.0-6 · DNA 1.2.0"), per-loader mod warnings and error
  text live in `components/game/modloaders.ts`; the one loader row is `ModloaderRow` (components/play/ModloaderPanel:
  Play's `ModloadersPanel`, the Settings game dialog's `ModloaderList`). Never hard-code "UE4SS" in a new screen.
- `GameSelectBar` (components/game) — the only game switcher (Play and Settings → Games). `GameArt` — key art / name tile. `ArtThumb` — cheap thumbnail of a big image.
- Icons: `CogIcon` (settings), `DiscordIcon`, `WindowIcon glyph=minimize|maximize|restore|close` — inline SVG, aria-hidden; the control carries the label.
- Shell: `Page width=narrow|default|wide|full`, `PageHeader title facts|description actions size=md|lg`.
- Raw classes when you need them: `umh-panel umh-card umh-card-art umh-card-body umh-card-meta umh-bar umh-inset umh-frame umh-blk(-accent|-primary|-sm…) umh-seg umh-facts umh-h3 umh-label`.

## Layout
- Page, gaps and panel padding: see Sizes (`Page` and `Panel padding` do it; don't override).
- Rows of block buttons: equal columns (`grid grid-cols-3 gap-[22px]`). Toolbars: `size="sm"` single-line.
- Panels float on the art; don't put a panel inside a panel (use `Inset` or `Rule`).
- Heights: title bar 34, nav 68, footer 62 (`--titlebar-h`, `--nav-h`, `--footer-h`).
- `#main-scroll` always shows its chunky scrollbar track (`overflow-y: scroll`, stable gutter): no sideways
  shift between short and long pages or when a dialog opens.
- Responsive: check 960×600 → 1600×1000. Use fluid grids (`grid-cols-[repeat(auto-fill,minmax(min(100%,Npx),1fr))]`)
  and `min-w-0`, not fixed widths. Mixing `md:` with `min-[…]:` breakpoints sorts unpredictably: use one kind per element.
- Every enabled control shows the pointer (global rule in styles.css); clickable cards are real buttons
  (the ModCard/GameCard pattern: a button in the title whose `::after` covers the card).

## Do
- Friendly, slightly cheeky copy with exclamation marks on block subtitles ("With Installed Mods!").
- 3px borders, 8–10px radii, heavy titles, accent only for the one main action and emphasis.
- 120–180ms transitions; the press moves the block into its ledge. Respect reduced motion (global).
- Keep focus visible (global `acc-text` outline) and every control reachable by keyboard.

## Don't
- No sidebar, no icon in front of labels, no pills/chips, no 1px grey borders, no lucide decoration,
  no status-chip rows, no tooltips on things that have text, no glows or gradient washes
  (the accent block's sheen is the only gradient), no Inter, no `filter: blur` on window-sized layers.
