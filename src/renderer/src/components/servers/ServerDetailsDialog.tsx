import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { ManagedGame, ModListPlan, ServerEntry } from '@shared/types';
import { BlockButton, BlockLink, Button, Checkbox, Dialog, EmptyState, Facts, FrameBox, IconButton, Input, Rule, confirm, toast } from '@/components/ui';
import { ExternalLink, PlainText, SafeMarkdown } from '@/components/safe';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { useCommandMutation } from '@/data';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { ServerArt } from './ServerArt';
import { isFull } from './server-filter';
import { joinArgs, joinBlock, joinErrorKind } from './server-join';
import type { JoinErrorKind } from './server-join';

export interface ServerDetailsDialogProps {
    game: ManagedGame;
    /** The server, or null when the deep-linked id is not (or no longer) listed. */
    server: ServerEntry | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onRefresh: () => void;
}

/** Server facts, description and the join flow (review mods → password → join). */
export function ServerDetailsDialog({ game, server, open, onOpenChange, onRefresh }: ServerDetailsDialogProps) {
    const { t } = useI18n();
    if (!server) {
        return (
            <Dialog open={open} onOpenChange={onOpenChange} title={t('servers.details.goneTitle')} size="sm">
                <EmptyState
                    size="sm"
                    title={t('servers.details.goneTitle')}
                    description={t('servers.details.goneBody')}
                    action={<BlockButton size="sm" title={t('servers.refresh')} onClick={onRefresh} />}
                />
            </Dialog>
        );
    }
    // Keyed so the password field and review state reset per server.
    return <ServerDetails key={server.id} game={game} server={server} open={open} onOpenChange={onOpenChange} />;
}

function ServerDetails({ game, server, open, onOpenChange }: { game: ManagedGame; server: ServerEntry; open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t, locale } = useI18n();
    const passwordId = useId();
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [remember, setRemember] = useState(true);
    const [replaceSaved, setReplaceSaved] = useState(false);
    const [joinError, setJoinError] = useState<{ kind: JoinErrorKind; message: string } | null>(null);
    const [includeOptional, setIncludeOptional] = useState(false);
    const [plan, setPlan] = useState<ModListPlan | null>(null);
    const [planOpen, setPlanOpen] = useState(false);
    const [reviewed, setReviewed] = useState(false);

    const planList = useCommandMutation('mods.planList', {
        onSuccess: (result) => {
            if (!result) return;
            setPlan(result);
            setPlanOpen(true);
        },
    });
    const forget = useCommandMutation('servers.forgetPassword', {
        successToast: t('servers.join.forgotten'),
        invalidate: [['cmd', 'servers.list']],
    });
    const join = useCommandMutation('servers.join', {
        errorToast: false,
        invalidate: [['cmd', 'servers.list']],
        onSuccess: () => {
            toast.success(t('servers.join.launching', { game: game.name }), { description: t('servers.join.launchingHint') });
            onOpenChange(false);
        },
        onError: (error) => setJoinError({ kind: joinErrorKind(error), message: errorMessage(error) }),
    });

    const usingSaved = server.hasPassword && server.hasSavedPassword && !replaceSaved;
    const typed = usingSaved ? '' : password;
    const block = joinBlock(game, server, typed);
    const needsMods = server.requiredModCount > 0 || server.optionalModCount > 0;
    const busy = join.isPending || planList.isPending;
    const nf = new Intl.NumberFormat(locale);

    const onForget = async () => {
        const ok = await confirm({
            title: t('servers.join.forgetTitle'),
            description: t('servers.join.forgetBody'),
            confirmLabel: t('servers.join.forget'),
            tone: 'danger',
        });
        if (ok) forget.mutate({ serverId: server.id });
    };

    const onJoin = () => {
        if (block || busy) return;
        setJoinError(null);
        join.mutate(joinArgs(game.id, server.id, typed, remember));
    };

    const players =
        server.players === null ? t('common.unknown') : server.maxPlayers ? `${nf.format(server.players)} / ${nf.format(server.maxPlayers)}` : nf.format(server.players);
    const joinSubtitle = block === 'needsPassword' ? t('servers.join.enterPasswordSub') : t('servers.join.joinSub', { game: game.name });

    return (
        <>
            <Dialog
                open={open}
                onOpenChange={onOpenChange}
                size="lg"
                dismissible={!join.isPending}
                media={
                    <FrameBox className="h-[min(240px,26vh)]">
                        <ServerArt server={server} className="size-full" logoClassName="size-14" />
                    </FrameBox>
                }
                title={<PlainText text={server.name} />}
                description={
                    <Facts
                        parts={[
                            <>
                                <em className={cn(isFull(server) && 'text-warning-ink')}>{players}</em> {t('servers.card.players', { count: server.players ?? 0 })}
                            </>,
                            server.gameVersion ? <PlainText text={server.gameVersion} /> : null,
                            server.platform ? <PlainText text={server.platform} className="capitalize" /> : null,
                            server.hasPassword ? (server.hasSavedPassword ? t('servers.card.saved') : t('servers.card.locked')) : null,
                            server.requiredModCount || server.optionalModCount
                                ? t('servers.card.mods', { count: server.requiredModCount, optional: server.optionalModCount })
                                : t('servers.card.vanilla'),
                        ]}
                    />
                }
                footerClassName="grid grid-cols-[minmax(0,1fr)_200px] gap-3"
                footer={
                    <>
                        <BlockButton
                            variant="accent"
                            title={t('servers.join.join')}
                            subtitle={joinSubtitle}
                            onClick={onJoin}
                            disabled={!!block || planList.isPending}
                            loading={join.isPending}
                        />
                        <BlockButton title={t('common.close')} onClick={() => onOpenChange(false)} disabled={join.isPending} />
                    </>
                }
            >
                <div className="flex flex-col gap-4">
                    <PlainText as="p" text={server.description} className="text-base leading-[1.55] text-heading" />

                    {server.longDescription ? (
                        <section aria-label={t('servers.details.about')} className="text-base leading-[1.55]">
                            <SafeMarkdown source={server.longDescription} />
                        </section>
                    ) : null}

                    {server.discordInvite ? (
                        <p className="text-sm text-muted">
                            <ExternalLink href={server.discordInvite} className="font-bold">
                                {t('servers.details.discord')}
                            </ExternalLink>
                            {' · '}
                            {t('common.opensInBrowser')}
                        </p>
                    ) : null}

                    <Rule />

                    <section aria-labelledby={`${passwordId}-join`} className="flex flex-col gap-4">
                        <h3 id={`${passwordId}-join`} className="sr-only">
                            {t('servers.join.title')}
                        </h3>

                        {block === 'notFullGame' || block === 'invalidGame' ? <BlockNotice kind={block} game={game} /> : null}

                        {needsMods ? (
                            <Step title={t('servers.join.modsTitle')} done={reviewed}>
                                <p className="text-sm text-muted">
                                    {server.requiredModCount
                                        ? t('servers.join.modsBody', { count: server.requiredModCount })
                                        : t('servers.join.modsOptionalOnly', { count: server.optionalModCount })}
                                </p>
                                <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
                                    <BlockButton
                                        size="sm"
                                        variant={reviewed ? 'default' : 'primary'}
                                        title={reviewed ? t('servers.join.reviewAgain') : t('servers.join.review')}
                                        loading={planList.isPending}
                                        disabled={join.isPending || game.variant !== 'game' || !game.valid}
                                        onClick={() => planList.mutate({ gameId: game.id, source: { kind: 'server', serverId: server.id, includeOptional } })}
                                    />
                                    {server.optionalModCount > 0 ? (
                                        <label className="flex items-center gap-2.5 text-sm">
                                            <Checkbox checked={includeOptional} onCheckedChange={(v) => setIncludeOptional(v === true)} />
                                            {t('servers.join.includeOptional', { count: server.optionalModCount })}
                                        </label>
                                    ) : null}
                                </div>
                            </Step>
                        ) : null}

                        {server.hasPassword ? (
                            <Step title={t('servers.join.passwordTitle')} done={usingSaved || password.length > 0}>
                                {usingSaved ? (
                                    <div className="flex flex-wrap items-center gap-3">
                                        <p className="min-w-0 flex-1 text-sm text-muted">{t('servers.join.savedPassword')}</p>
                                        <BlockButton size="xs" title={t('servers.join.useOther')} onClick={() => setReplaceSaved(true)} />
                                        <BlockButton size="xs" title={t('servers.join.forget')} onClick={() => void onForget()} loading={forget.isPending} />
                                    </div>
                                ) : (
                                    <div className="flex flex-col gap-2">
                                        <label htmlFor={passwordId} className="sr-only">
                                            {t('servers.join.passwordLabel')}
                                        </label>
                                        <Input
                                            id={passwordId}
                                            type={showPassword ? 'text' : 'password'}
                                            value={password}
                                            maxLength={256}
                                            autoComplete="off"
                                            spellCheck={false}
                                            placeholder={t('servers.join.passwordPlaceholder')}
                                            invalid={joinError?.kind === 'password'}
                                            aria-describedby={joinError?.kind === 'password' ? `${passwordId}-err` : undefined}
                                            onChange={(e) => {
                                                setPassword(e.target.value);
                                                if (joinError?.kind === 'password') setJoinError(null);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') onJoin();
                                            }}
                                            containerClassName="max-w-md"
                                            trailing={
                                                <IconButton
                                                    icon={showPassword ? EyeOff : Eye}
                                                    size="xs"
                                                    tooltip={false}
                                                    label={showPassword ? t('servers.join.hidePassword') : t('servers.join.showPassword')}
                                                    onClick={() => setShowPassword((v) => !v)}
                                                />
                                            }
                                        />
                                        {joinError?.kind === 'password' ? (
                                            <p id={`${passwordId}-err`} role="alert" className="text-sm font-semibold text-danger-ink">
                                                {t('servers.joinErrors.password')}
                                            </p>
                                        ) : null}
                                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                                            <label className="flex items-center gap-2.5 text-sm">
                                                <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                                                {t('servers.join.remember')}
                                            </label>
                                            {server.hasSavedPassword ? (
                                                <Button size="sm" variant="link" className="text-sm" onClick={() => setReplaceSaved(false)}>
                                                    {t('servers.join.useSaved')}
                                                </Button>
                                            ) : null}
                                        </div>
                                    </div>
                                )}
                            </Step>
                        ) : null}

                        {joinError && joinError.kind !== 'password' ? <JoinErrorNotice error={joinError} game={game} /> : null}
                    </section>
                </div>
            </Dialog>
            <PlanDialog
                plan={plan}
                open={planOpen}
                onOpenChange={(next) => {
                    setPlanOpen(next);
                    if (!next) setReviewed(true);
                }}
            />
        </>
    );
}

/** One join step: a heavy title (with "done!" once it's sorted) and its controls. */
function Step({ title, done, children }: { title: string; done: boolean; children: ReactNode }) {
    const { t } = useI18n();
    return (
        <div>
            <h4 className="text-lg font-extrabold text-heading">
                {title}
                {done ? <span className="ml-2 text-sm font-bold text-acc-text">{t('servers.join.done')}</span> : null}
            </h4>
            <div className="mt-1">{children}</div>
        </div>
    );
}

function BlockNotice({ kind, game }: { kind: 'notFullGame' | 'invalidGame'; game: ManagedGame }) {
    const { t } = useI18n();
    return (
        <div role="note" className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-base font-bold text-warning-ink">
                {kind === 'notFullGame' ? t('servers.joinErrors.notFullGame') : t('servers.joinErrors.invalidGame', { game: game.name })}
            </p>
            {kind === 'invalidGame' ? <BlockLink to="/settings/games" size="xs" title={t('play.openGameSettings')} /> : null}
        </div>
    );
}

function JoinErrorNotice({ error, game }: { error: { kind: JoinErrorKind; message: string }; game: ManagedGame }) {
    const { t } = useI18n();
    const title =
        error.kind === 'notFullGame'
            ? t('servers.joinErrors.notFullGame')
            : error.kind === 'invalidGame'
              ? t('servers.joinErrors.invalidGame', { game: game.name })
              : error.kind === 'gone'
                ? t('servers.details.goneTitle')
                : error.kind === 'busy'
                  ? t('servers.joinErrors.busy')
                  : t('servers.joinErrors.generic');
    return (
        <div role="alert" className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
                <p className="text-base font-bold text-danger-ink">{title}</p>
                <p className="selectable mt-0.5 text-sm break-words text-muted">{error.message}</p>
            </div>
            {error.kind === 'invalidGame' ? <BlockLink to="/settings/games" size="xs" title={t('play.openGameSettings')} /> : null}
        </div>
    );
}
