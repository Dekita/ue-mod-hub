/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/modloaders/Ue4ssSettingsDialog.tsx
* 
* Shows a dialog for viewing and editing the UE4SS settings of a managed game.
* 
*/
import { useMemo, useState } from 'react';
import type { ManagedGame, Ue4ssSettings } from '@shared/types';
import { BlockButton, Caret, Dialog, ErrorState, Input, Select, SettingRow, Skeleton, Switch } from '@/components/ui';
import { useCommandMutation, useCommandQuery } from '@/data';
import { isMessageKey, useI18n } from '@/i18n';

type Draft = Record<string, string>;
type ConsoleMode = 'off' | 'console' | 'gui';

const BOOL_STYLES = [
    ['1', '0'],
    ['true', 'false'],
] as const;

function boolStyle(value: string): readonly [string, string] | null {
    const lower = value.trim().toLowerCase();
    return BOOL_STYLES.find((pair) => pair.includes(lower as never)) ?? null;
}

/** Edits UE4SS-settings.ini for one game: common options up top, every key under "All settings". */
export function Ue4ssSettingsDialog({ game, open, onOpenChange }: { game: ManagedGame; open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useI18n();
    const settings = useCommandQuery('modloader.getSettings', { gameId: game.id }, { staleTime: 0 });
    const [draft, setDraft] = useState<Draft>({});
    const [showAll, setShowAll] = useState(false);
    const save = useCommandMutation('modloader.setSettings', {
        successToast: t('ue4ss.saved'),
        onSuccess: () => {
            setDraft({});
            onOpenChange(false);
        },
        invalidate: [['cmd', 'modloader.getSettings']],
    });

    const value = (section: string, key: string): string => draft[`${section}.${key}`] ?? settings.data?.[section]?.[key] ?? '';
    const set = (section: string, key: string, next: string) => {
        const original = settings.data?.[section]?.[key];
        setDraft((d) => {
            const copy = { ...d };
            if (next === original) delete copy[`${section}.${key}`];
            else copy[`${section}.${key}`] = next;
            return copy;
        });
    };

    const consoleMode: ConsoleMode =
        value('Debug', 'GuiConsoleEnabled') === '1' && value('Debug', 'GuiConsoleVisible') === '1' ? 'gui' : value('Debug', 'ConsoleEnabled') === '1' ? 'console' : 'off';
    const setConsoleMode = (mode: ConsoleMode) => {
        set('Debug', 'ConsoleEnabled', mode === 'console' ? '1' : '0');
        set('Debug', 'GuiConsoleEnabled', mode === 'gui' ? '1' : '0');
        set('Debug', 'GuiConsoleVisible', mode === 'gui' ? '1' : '0');
    };
    const changes = Object.keys(draft).length;

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            title={t('ue4ss.title', { game: game.name })}
            description={t('ue4ss.description')}
            size="lg"
            dismissible={!save.isPending}
            footer={
                <>
                    {changes ? <span className="mr-auto pl-3 text-sm font-bold text-acc-text">{t('ue4ss.unsaved', { count: changes })}</span> : null}
                    <BlockButton size="sm" title={t('common.cancel')} onClick={() => onOpenChange(false)} />
                    <BlockButton
                        size="sm"
                        variant="accent"
                        title={t('ue4ss.save')}
                        disabled={!changes}
                        loading={save.isPending}
                        onClick={() => save.mutate({ gameId: game.id, values: draft })}
                    />
                </>
            }
        >
            {settings.isLoading ? (
                <div className="flex flex-col gap-3" aria-label={t('ue4ss.loading')}>
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                </div>
            ) : settings.isError ? (
                <ErrorState size="sm" error={settings.error} onRetry={() => void settings.refetch()} />
            ) : settings.data ? (
                <div className="flex flex-col gap-4">
                    <section>
                        <h3 className="umh-h3 text-heading">{t('ue4ss.common')}</h3>
                        <div className="flex flex-col">
                            <SettingRow
                                title={t('ue4ss.console')}
                                description={t('ue4ss.consoleDescription')}
                                control={(p) => (
                                    <Select<ConsoleMode>
                                        id={p.id}
                                        className="w-40"
                                        value={consoleMode}
                                        onValueChange={setConsoleMode}
                                        options={[
                                            { value: 'off', label: t('ue4ss.consoleChoices.off') },
                                            { value: 'console', label: t('ue4ss.consoleChoices.console') },
                                            { value: 'gui', label: t('ue4ss.consoleChoices.gui') },
                                        ]}
                                    />
                                )}
                            />
                            <SettingRow
                                title={t('ue4ss.graphicsApi')}
                                description={t('ue4ss.graphicsApiDescription')}
                                control={(p) => (
                                    <Select
                                        id={p.id}
                                        className="w-40"
                                        value={value('Debug', 'GraphicsAPI').toLowerCase() || 'opengl'}
                                        onValueChange={(v) => set('Debug', 'GraphicsAPI', v)}
                                        disabled={consoleMode !== 'gui'}
                                        options={[
                                            { value: 'dx11', label: 'DirectX 11' },
                                            { value: 'd3d11', label: 'Direct3D 11' },
                                            { value: 'opengl', label: 'OpenGL' },
                                        ]}
                                    />
                                )}
                            />
                        </div>
                    </section>
                    <section className="border-t-3 border-edge pt-3.5">
                        <button
                            type="button"
                            onClick={() => setShowAll((v) => !v)}
                            aria-expanded={showAll}
                            className="flex w-full items-center gap-2.5 rounded-md text-left"
                        >
                            <span className="min-w-0 flex-1">
                                <span className="umh-h3 block text-heading">{t('ue4ss.showAll')}</span>
                                <span className="block text-sm text-muted">{t('ue4ss.showAllDescription')}</span>
                            </span>
                            <Caret open={showAll} />
                        </button>
                        {showAll ? <AllSettings data={settings.data} value={value} set={set} draft={draft} /> : null}
                    </section>
                </div>
            ) : null}
        </Dialog>
    );
}

function AllSettings({
    data,
    value,
    set,
    draft,
}: {
    data: Ue4ssSettings;
    value: (section: string, key: string) => string;
    set: (section: string, key: string, next: string) => void;
    draft: Draft;
}) {
    const { t } = useI18n();
    const sections = useMemo(() => Object.entries(data).filter(([, keys]) => Object.keys(keys).length > 0), [data]);
    if (!sections.length) return <p className="py-4 text-sm text-muted">{t('ue4ss.empty')}</p>;
    return (
        <div className="mt-3 flex flex-col gap-3">
            {sections.map(([section, keys]) => (
                <fieldset key={section} className="umh-inset px-4 pt-1 pb-1.5">
                    <legend className="sr-only">{section}</legend>
                    <p aria-hidden className="pt-2 font-mono text-[0.8125rem] font-bold text-acc-text">
                        [{section}]
                    </p>
                    <div className="flex flex-col">
                        {Object.keys(keys).map((key) => {
                            const nameKey = `ue4ss.sections.${section}.${key}.name`;
                            const descKey = `ue4ss.sections.${section}.${key}.desc`;
                            const current = value(section, key);
                            const original = data[section]?.[key] ?? '';
                            const style = boolStyle(original);
                            const changed = `${section}.${key}` in draft;
                            return (
                                <SettingRow
                                    key={key}
                                    className="py-2.5"
                                    title={
                                        <span className="inline-flex items-center gap-1.5">
                                            {isMessageKey(nameKey) ? t(nameKey) : key}
                                            {changed ? (
                                                <span className="font-bold text-acc-text">
                                                    <span aria-hidden>*</span>
                                                    <span className="sr-only">{t('ue4ss.changedMark')}</span>
                                                </span>
                                            ) : null}
                                        </span>
                                    }
                                    description={isMessageKey(descKey) ? t(descKey) : `${section}.${key}`}
                                    control={(p) =>
                                        style ? (
                                            <Switch {...p} checked={current.trim().toLowerCase() === style[0]} onCheckedChange={(on) => set(section, key, on ? style[0] : style[1])} />
                                        ) : (
                                            <Input
                                                {...p}
                                                size="sm"
                                                className="w-44 font-mono"
                                                value={current}
                                                inputMode={/^-?\d+(\.\d+)?$/.test(original) ? 'decimal' : undefined}
                                                onChange={(e) => set(section, key, e.target.value)}
                                                maxLength={512}
                                            />
                                        )
                                    }
                                />
                            );
                        })}
                    </div>
                </fieldset>
            ))}
        </div>
    );
}
