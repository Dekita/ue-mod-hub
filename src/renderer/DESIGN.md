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
`umh-h1` 36/800 (Play) — PageHeader uses 28px; `umh-h2` 20/700. Block titles 16/700 (sm 15/600, xs 13/600).
**Lexend Zetta 800** (`umh-brand`) only for brand moments: the app name in the title bar and on About.
It is very wide: keep it to short uppercase words and tune size per place; headings that hold a game
name (Play) stay Lexend 800.

## Kit
- `BlockButton title subtitle? variant=default|accent|primary|danger|ghost size=lg|md|sm|xs loading` — two-line pressable block; one `accent` per screen.
- `Button` / `IconButton` — older API, same block look (Button drops `icon` when it has a label). `CloseButton` = modal ✕.
- `Panel`, `Card` (variant default=panel, raised=card, inset), `CardHeader/Body/Footer` — chunky surfaces.
- `Bar` — tinted bar row. `Inset` — dark well. `Frame` / `FrameBox` — double-framed image/content.
- `Heading level=1|2`, `Rule` (3px divider), `Facts parts={[{em:'17 mods'},' ready to go', …]}` — the "a · b · c" line.
- `Tabs/TabsList/TabsTrigger/TabsContent` and `SegTabs` — the segmented strip (`adornment` → "Installed · 17").
- `Input`, `Textarea`, `Select`, `Field`, `SettingRow` (text left, control right), `Switch`, `Checkbox`, `Slider`.
- `Dialog title description footer media size=sm|md|lg|xl` — the mockup modal; footer takes BlockButtons (`size="sm"`).
- `confirm({...})`, `toast.success/error/…`, `DropdownMenu*`, `Caret`, `ProgressBar`, `Spinner`, `Skeleton`,
  `EmptyState` / `ErrorState` (plain text + a block button), `Badge tone variant=text|flag` (coloured text or square flag), `ScrollArea`, `Tooltip` (icon-only controls).
- Mod loaders (UE4SS, DNA): names, summaries ("UE4SS v3.1.0-6 · DNA 1.2.0"), per-loader mod warnings and error
  text live in `components/game/modloaders.ts`; the one loader row is `ModloaderRow` (components/play/ModloaderPanel:
  Play's `ModloadersPanel`, the Settings game dialog's `ModloaderList`). Never hard-code "UE4SS" in a new screen.
- `GameSelectBar` (components/game) — the only game switcher (Play and Settings → Games). `GameArt` — key art / name tile. `ArtThumb` — cheap thumbnail of a big image.
- Icons: `CogIcon` (settings), `DiscordIcon`, `WindowIcon glyph=minimize|maximize|restore|close` — inline SVG, aria-hidden; the control carries the label.
- Shell: `Page width=narrow|default|wide|full`, `PageHeader title facts|description actions size=md|lg`.
- Raw classes when you need them: `umh-panel umh-card umh-bar umh-inset umh-frame umh-blk(-accent|-primary|-sm…) umh-seg umh-facts`.

## Layout
- Page: 34px top, 80px sides (32px under 1200px), 20px vertical gap (`Page` does this). Max 1280px wide.
- Grids of cards: 22px gaps. Inside panels: 10px padding around framed art, 18–20px around text.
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
