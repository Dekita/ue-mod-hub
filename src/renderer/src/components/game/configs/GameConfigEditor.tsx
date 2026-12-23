/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/game/configs/GameConfigEditor.tsx
*
* The game-config editor: name, Nexus page, where the game lives (found from its folder), Steam app
* id, which mod loaders to offer, its pictures and colours. Saves the game.json (and theme.css) into
* the user's games folder; a new config can manage its folder as the game at once. Configs the user
* made can be exported as a zip to share. Advanced fields stay in game.json and are kept on save.
*
*/
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { GameArt, GameConfigDraft } from '@shared/types';
import { THEME_COLOUR_VARS } from '@shared/theme-colours';
import type { ThemeColourVar } from '@shared/theme-colours';
import { BlockButton, Dialog, ErrorState, Field, IconButton, Input, Rule, SettingRow, Skeleton, Switch, Textarea, ThinCrossIcon, confirm } from '@/components/ui';
import { useCommandMutation, useCommandQuery } from '@/data';
import { useI18n } from '@/i18n';

/** Colours a theme starts from when the user switches "Own colours" on (a dark navy theme). */
const STARTER_COLOURS: Record<ThemeColourVar, string> = {
    '--dek-body-color': '#050a1e',
    '--dek-text-color': '#b3b6d1',
    '--dek-modal-body-color': '#0e1433',
    '--dek-modal-text-color': '#999cc2',
    '--dek-modal-border-color': '#1c2047',
    '--dek-card-body-color': '#131a40',
    '--dek-info-normal': '#464f7c',
    '--dek-primary-normal': '#2d3572',
    '--dek-primary-light': '#5a64a3',
    '--dek-success-normal': '#552a3c',
    '--dek-success-darker': '#3d1c29',
    '--dek-warning-normal': '#d0a35a',
};

export type ConfigEditorTarget = { kind: 'new'; path: string; draft: GameConfigDraft } | { kind: 'edit'; key: string };

export function GameConfigEditor({ target, onClose }: { target: ConfigEditorTarget; onClose: () => void }) {
    const { t } = useI18n();
    const existing = useCommandQuery('gameConfigs.get', target.kind === 'edit' ? { key: target.key } : { key: 'x' }, { enabled: target.kind === 'edit', gcTime: 0, staleTime: 0 });
    if (target.kind === 'new') return <EditorDialog title={t('configs.editor.newTitle')} initial={target.draft} configKey={null} path={target.path} art={null} own usedBy={0} onClose={onClose} />;
    if (existing.isLoading || existing.isError || !existing.data) {
        return (
            <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} size="lg" title={t('configs.editor.editTitle')}>
                {existing.isError ? <ErrorState error={existing.error} onRetry={() => void existing.refetch()} /> : <Skeleton className="h-64 w-full" />}
            </Dialog>
        );
    }
    const data = existing.data;
    return <EditorDialog key={data.key} title={t('configs.editor.editTitle')} initial={data.draft} configKey={data.key} path={null} art={data.art} own={data.ownConfig} usedBy={data.usedBy.length} onClose={onClose} />;
}

interface EditorDialogProps {
    title: string;
    initial: GameConfigDraft;
    /** Null for a config not saved yet. */
    configKey: string | null;
    /** The game folder a new config is made for (managed as the game on save). */
    path: string | null;
    art: GameArt | null;
    own: boolean;
    usedBy: number;
    onClose: () => void;
}

function EditorDialog({ title, initial, configKey, path, art: initialArt, own, usedBy, onClose }: EditorDialogProps) {
    const { t } = useI18n();
    const [draft, setDraft] = useState<GameConfigDraft>(initial);
    const [art, setArt] = useState<GameArt | null>(initialArt);
    const set = <K extends keyof GameConfigDraft>(key: K, value: GameConfigDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

    const save = useCommandMutation('gameConfigs.save', {
        successToast: configKey ? t('configs.editor.saved', { name: draft.name }) : path ? t('configs.editor.createdAndAdded', { name: draft.name }) : t('configs.editor.created', { name: draft.name }),
        onSuccess: () => onClose(),
    });
    const pickImage = useCommandMutation('gameConfigs.pickImage', { onSuccess: (next) => (next ? setArt(next) : undefined) });
    const removeImage = useCommandMutation('gameConfigs.removeImage', { onSuccess: setArt });
    const exportConfig = useCommandMutation('gameConfigs.export', { successToast: (saved) => (saved ? t('configs.exported', { path: saved }) : null) });
    const remove = useCommandMutation('gameConfigs.remove', { successToast: t('configs.removed', { name: initial.name }), onSuccess: () => onClose() });

    const nameMissing = draft.name.trim() === '';
    const layoutMissing = draft.projectRoot.trim() === '' || draft.exe.trim() === '';
    const onRemove = async () => {
        if (!configKey) return;
        const ok = await confirm({ title: t('configs.removeTitle', { name: initial.name }), description: t('configs.removeBody'), confirmLabel: t('configs.remove'), tone: 'danger' });
        if (ok) remove.mutate({ key: configKey });
    };

    return (
        <Dialog
            open
            onOpenChange={(open) => (open ? undefined : onClose())}
            dismissible={!save.isPending}
            size="lg"
            title={title}
            description={configKey ? t('configs.editor.editHint') : t('configs.editor.newHint')}
            footer={
                <>
                    {configKey && usedBy === 0 ? (
                        <BlockButton size="sm" variant="danger" className="mr-auto" tooltip={t('tips.configs.remove')} title={t('configs.remove')} onClick={() => void onRemove()} loading={remove.isPending} />
                    ) : null}
                    {configKey && own ? <BlockButton size="sm" tooltip={t('tips.configs.export')} title={t('configs.export')} onClick={() => exportConfig.mutate({ key: configKey })} loading={exportConfig.isPending} /> : null}
                    <BlockButton size="sm" title={t('common.cancel')} onClick={onClose} disabled={save.isPending} />
                    <BlockButton
                        size="sm"
                        variant="primary"
                        title={configKey ? t('configs.editor.save') : path ? t('configs.editor.createAndAdd') : t('configs.editor.create')}
                        disabled={nameMissing || layoutMissing}
                        loading={save.isPending}
                        onClick={() => save.mutate({ key: configKey, draft, ...(path && !configKey ? { addPath: path } : {}) })}
                    />
                </>
            }
        >
            <div className="flex flex-col gap-5">
                <Section title={t('configs.editor.about')}>
                    <Field label={t('configs.editor.name')} error={nameMissing ? t('configs.editor.nameNeeded') : undefined}>
                        {(p) => <Input {...p} value={draft.name} maxLength={80} onChange={(e) => set('name', e.target.value)} />}
                    </Field>
                    <Field label={t('configs.editor.description')} description={t('configs.editor.descriptionHint')}>
                        {(p) => <Textarea {...p} rows={2} value={draft.description} maxLength={500} onChange={(e) => set('description', e.target.value)} />}
                    </Field>
                    <Field label={t('configs.editor.nexusSlug')} description={t('configs.editor.nexusSlugHint')}>
                        {(p) => <Input {...p} value={draft.nexusSlug} maxLength={64} placeholder="mycoolgame" onChange={(e) => set('nexusSlug', e.target.value.replace(/[^a-z0-9_-]/gi, '').toLowerCase())} />}
                    </Field>
                </Section>

                <Section title={t('configs.editor.where')} hint={path ? t('configs.editor.foundIn', { path }) : t('configs.editor.whereHint')}>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={t('configs.editor.projectRoot')} description={t('configs.editor.projectRootHint')}>
                            {(p) => <Input {...p} value={draft.projectRoot} maxLength={260} onChange={(e) => set('projectRoot', e.target.value)} />}
                        </Field>
                        <Field label={t('configs.editor.exe')} description={t('configs.editor.exeHint')}>
                            {(p) => <Input {...p} value={draft.exe} maxLength={260} onChange={(e) => set('exe', e.target.value)} />}
                        </Field>
                    </div>
                    {draft.platform === 'steam' ? (
                        <>
                            <Field label={t('configs.editor.steamAppId')} description={t('configs.editor.steamAppIdHint')}>
                                {(p) => <Input {...p} value={draft.steamAppId} inputMode="numeric" maxLength={20} placeholder="1623730" onChange={(e) => set('steamAppId', e.target.value.replace(/\D/g, ''))} />}
                            </Field>
                            <SettingRow
                                title={t('configs.editor.launchViaSteam')}
                                description={t('configs.editor.launchViaSteamHint')}
                                control={(p) => <Switch {...p} checked={draft.launchViaSteam && draft.steamAppId !== ''} disabled={draft.steamAppId === ''} onCheckedChange={(v) => set('launchViaSteam', v)} />}
                            />
                        </>
                    ) : null}
                </Section>

                <Section title={t('configs.editor.loaders')} hint={t('configs.editor.loadersHint')}>
                    <SettingRow
                        title={t('modloaders.kinds.ue4ss.name')}
                        description={t('modloaders.kinds.ue4ss.about')}
                        control={(p) => <Switch {...p} checked={draft.loaders.ue4ss} onCheckedChange={(v) => set('loaders', { ...draft.loaders, ue4ss: v })} />}
                    />
                    <SettingRow
                        title={t('modloaders.kinds.dna.name')}
                        description={t('modloaders.kinds.dna.about')}
                        control={(p) => <Switch {...p} checked={draft.loaders.dna} onCheckedChange={(v) => set('loaders', { ...draft.loaders, dna: v })} />}
                    />
                </Section>

                <Section title={t('configs.editor.pictures')} hint={configKey ? t('configs.editor.picturesHint') : t('configs.editor.picturesLater')}>
                    {configKey && art ? (
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-wrap gap-3">
                                <Picture label={t('configs.editor.card')} url={art.card} onRemove={art.card ? () => removeImage.mutate({ key: configKey, fileName: fileNameOf(art.card!) }) : undefined} removeLabel={t('configs.editor.removePicture')} />
                                {art.backgrounds.map((url) => (
                                    <Picture key={url} label={t('configs.editor.background')} url={url} onRemove={() => removeImage.mutate({ key: configKey, fileName: fileNameOf(url) })} removeLabel={t('configs.editor.removePicture')} />
                                ))}
                            </div>
                            <div className="flex flex-wrap gap-2.5">
                                <BlockButton size="xs" tooltip={t('tips.configs.card')} title={art.card ? t('configs.editor.replaceCard') : t('configs.editor.addCard')} onClick={() => pickImage.mutate({ key: configKey, kind: 'card' })} loading={pickImage.isPending && pickImage.variables.kind === 'card'} />
                                <BlockButton size="xs" tooltip={t('tips.configs.background')} title={t('configs.editor.addBackground')} onClick={() => pickImage.mutate({ key: configKey, kind: 'background' })} loading={pickImage.isPending && pickImage.variables.kind === 'background'} />
                            </div>
                        </div>
                    ) : null}
                </Section>

                <Section title={t('configs.editor.colours')}>
                    <SettingRow
                        className="py-0"
                        title={t('configs.editor.ownColours')}
                        description={t('configs.editor.ownColoursHint')}
                        control={(p) => <Switch {...p} checked={draft.colours !== null} onCheckedChange={(v) => set('colours', v ? { ...STARTER_COLOURS } : null)} />}
                    />
                    {draft.colours ? (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4 gap-y-2.5 pt-2">
                            {THEME_COLOUR_VARS.map((name) => (
                                <label key={name} className="flex items-center gap-2.5 text-sm text-text">
                                    <input
                                        type="color"
                                        value={draft.colours![name]}
                                        onChange={(e) => set('colours', { ...draft.colours!, [name]: e.target.value.toLowerCase() })}
                                        className="h-8 w-10 shrink-0 cursor-pointer rounded-md border-2 border-edge bg-transparent p-0.5"
                                    />
                                    <span className="min-w-0">{t(`configs.colours.${name}`)}</span>
                                </label>
                            ))}
                        </div>
                    ) : null}
                </Section>
            </div>
        </Dialog>
    );
}

function Section({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
    return (
        <section className="flex flex-col gap-2.5">
            <Rule />
            <div>
                <h3 className="umh-h3 text-heading">{title}</h3>
                {hint ? <p className="text-sm text-muted">{hint}</p> : null}
            </div>
            {children}
        </section>
    );
}

function Picture({ label, url, onRemove, removeLabel }: { label: string; url: string | null; onRemove?: () => void; removeLabel: string }) {
    return (
        <figure className="relative flex w-[150px] flex-col gap-1">
            {url ? <img src={url} alt="" className="aspect-video w-full rounded-md border-2 border-edge object-cover" /> : <span className="aspect-video w-full rounded-md border-2 border-dashed border-edge" />}
            <figcaption className="text-xs text-muted">{label}</figcaption>
            {onRemove ? <IconButton icon={ThinCrossIcon} label={removeLabel} variant="secondary" size="xs" className="absolute top-1 right-1" onClick={onRemove} /> : null}
        </figure>
    );
}

/** The file name in an app://game-art URL (…/<key>/<file>?v=…). */
function fileNameOf(url: string): string {
    return decodeURIComponent(url.split('?')[0]!.split('/').pop() ?? '');
}

