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
Themes: `scripts/generate-themes.mjs` maps each legacy theme file onto these (re-run after edits).

## Type
Source Sans 3 (self-hosted). 16px body. `umh-h1` 40/900 (Play) — PageHeader uses 32px; `umh-h2` 22/800;
`text-sm` 14 small, `text-xs` 13 meta. Bold = 700, block titles 800.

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
- `GameSelectBar` (components/game) — the only game switcher. `GameArt` — key art / monogram.
- Shell: `Page width=narrow|default|wide|full`, `PageHeader title facts|description actions size=md|lg`.
- Raw classes when you need them: `umh-panel umh-card umh-bar umh-inset umh-frame umh-blk(-accent|-primary|-sm…) umh-seg umh-facts`.

## Layout
- Page: 34px top, 80px sides (32px under 1200px), 20px vertical gap (`Page` does this). Max 1280px wide.
- Grids of cards: 22px gaps. Inside panels: 10px padding around framed art, 18–20px around text.
- Rows of block buttons: equal columns (`grid grid-cols-3 gap-[22px]`). Toolbars: `size="sm"` single-line.
- Panels float on the art; don't put a panel inside a panel (use `Inset` or `Rule`).
- Heights: title bar 34, nav 68, footer 62 (`--titlebar-h`, `--nav-h`, `--footer-h`).

## Do
- Friendly, slightly cheeky copy with exclamation marks on block subtitles ("With Installed Mods!").
- 3px borders, 8–10px radii, heavy titles, accent only for the one main action and emphasis.
- 120–180ms transitions; the press moves the block into its ledge. Respect reduced motion (global).
- Keep focus visible (global `acc-text` outline) and every control reachable by keyboard.

## Don't
- No sidebar, no icon in front of labels, no pills/chips, no 1px grey borders, no lucide decoration,
  no status-chip rows, no tooltips on things that have text, no glows or gradient washes
  (the accent block's sheen is the only gradient), no Inter.
