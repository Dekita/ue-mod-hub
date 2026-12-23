/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/BackdropSection.tsx
* 
* Settings section for choosing the background art source and its strength.
* 
*/
import { useState } from 'react';
import type { ReactNode } from 'react';
import { SettingRow, Slider, useRadioGroup } from '@/components/ui';
import { ArtThumb } from '@/components/game/ArtThumb';
import { useActiveGame, useGameCatalog, useSettings, useUpdateSettings } from '@/data';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { parseBackgroundId } from '@/theme/registry';
import { previewBackdropAmount } from '@/theme/ThemeController';
import { useI18n } from '@/i18n';
import { SettingsPanel } from './GeneralSections';

// ─────────────────────────── backgrounds ───────────────────────────

/** Settings → Customization → Background: the backdrop art (the active game's, another game's or none) and its strength. */
export function BackdropSection() {
    const { t, locale } = useI18n();
    const appearance = useSettings().data?.appearance;
    const { update } = useUpdateSettings();
    const catalog = useGameCatalog().data;
    const { game } = useActiveGame();
    const activeDef = catalog?.find((def) => def.key === game?.gameKey) ?? null;
    const current = appearance?.background ?? null;
    const others = (catalog ?? []).filter((def) => def.key !== activeDef?.key && def.art.backgrounds.length > 0);
    const parsed = parseBackgroundId(current);
    const [showOthers, setShowOthers] = useState(() => Boolean(parsed && parsed.owner !== 'active'));

    // The slider previews through a CSS variable (no re-render of the app) and saves on release.
    const saved = appearance?.backgroundOpacity ?? 0.35;
    const [drag, setDrag] = useState<number | null>(null);
    const strength = drag ?? saved;

    const pick = (id: string | null) => update({ appearance: { background: id } });
    const group = useRadioGroup<HTMLDivElement>();

    return (
        <SettingsPanel id="background-title" title={t('settings.appearance.background')} description={t('settings.appearance.backgroundDescription')} className="gap-4">
            <div role="radiogroup" aria-labelledby="background-title" className="flex flex-col gap-4" {...group}>
                <TileGrid>
                    <BackgroundTile selected={!current} onSelect={() => pick(null)} label={t('settings.appearance.backgroundNone')}>
                        <span className="grid size-full place-items-center bg-inset px-2 text-center text-sm font-bold text-muted">{t('settings.appearance.backgroundNone')}</span>
                    </BackgroundTile>
                    {activeDef && activeDef.art.backgrounds.length > 0 ? (
                        activeDef.art.backgrounds.map((url, i) => {
                            const id = `active:${i + 1}`;
                            return (
                                <BackgroundTile key={id} selected={current === id} onSelect={() => pick(id)} label={`${activeDef.name} ${i + 1}`} caption={t('settings.appearance.backgroundActive', { index: i + 1 })}>
                                    <ArtThumb url={url} className="size-full" />
                                </BackgroundTile>
                            );
                        })
                    ) : game ? (
                        <p className="col-span-2 self-center text-sm text-muted">{t('settings.appearance.backgroundNoArt', { game: game.name })}</p>
                    ) : null}
                </TileGrid>

                {others.length > 0 ? (
                    <div className="flex flex-col gap-3">
                        <button
                            type="button"
                            aria-expanded={showOthers}
                            // Names the list only while it exists: collapsed, the id would point at nothing.
                            aria-controls={showOthers ? 'background-others' : undefined}
                            onClick={() => setShowOthers((v) => !v)}
                            className="flex items-center gap-2 self-start rounded-md text-sm font-bold text-acc-text hover:underline"
                        >
                            <svg viewBox="0 0 12 12" className={cn('size-3 transition-transform duration-150', showOthers && 'rotate-90')} fill="currentColor" aria-hidden>
                                <path d="M4 2l5 4-5 4z" />
                            </svg>
                            {t('settings.appearance.backgroundOtherGames', { count: others.length })}
                        </button>
                        {showOthers ? (
                            <div id="background-others" className="flex animate-fade-in flex-col gap-3.5">
                                {others.map((def) => (
                                    <div key={def.key} className="flex flex-col gap-1.5">
                                        <h4 className="text-xs font-bold text-muted">{def.name}</h4>
                                        <TileGrid>
                                            {def.art.backgrounds.map((url, i) => {
                                                const id = `${def.key}:${i + 1}`;
                                                return (
                                                    <BackgroundTile key={id} selected={current === id} onSelect={() => pick(id)} label={`${def.name} ${i + 1}`}>
                                                        <ArtThumb url={url} className="size-full" />
                                                    </BackgroundTile>
                                                );
                                            })}
                                        </TileGrid>
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>

            <SettingRow
                className="flex-wrap border-t-3 border-edge pt-3.5 pb-0"
                title={t('settings.appearance.opacity')}
                description={t('settings.appearance.opacityDescription')}
                labelFor={false}
                control={() => (
                    <div className="flex w-[min(16rem,70vw)] items-center gap-3">
                        <Slider
                            label={t('settings.appearance.opacity')}
                            valueText={formatPercent(strength, locale)}
                            min={0}
                            max={1}
                            step={0.05}
                            value={strength}
                            disabled={!current}
                            onValueChange={(v) => {
                                setDrag(v);
                                previewBackdropAmount(v);
                            }}
                            onValueCommit={(v) => {
                                setDrag(null);
                                update({ appearance: { backgroundOpacity: v } });
                            }}
                        />
                        <span className="w-11 text-right text-sm font-bold text-heading tabular">{formatPercent(strength, locale)}</span>
                    </div>
                )}
            />
        </SettingsPanel>
    );
}

function TileGrid({ children }: { children: ReactNode }) {
    return <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3.5">{children}</div>;
}

function BackgroundTile({ selected, onSelect, label, caption, children }: { selected: boolean; onSelect: () => void; label: string; caption?: string; children: ReactNode }) {
    return (
        <button type="button" role="radio" aria-checked={selected} aria-label={label} onClick={onSelect} className="group flex min-w-0 flex-col gap-1.5 text-left focus-visible:outline-offset-4">
            <span
                className={cn(
                    'umh-frame relative aspect-video w-full transition-[box-shadow,filter] duration-150 group-hover:brightness-110',
                    selected && 'shadow-[0_0_0_3px_var(--c-acc-text)]',
                )}
            >
                {children}
            </span>
            {caption ? <span className={cn('truncate px-0.5 text-xs', selected ? 'font-bold text-heading' : 'text-muted')}>{caption}</span> : null}
        </button>
    );
}
