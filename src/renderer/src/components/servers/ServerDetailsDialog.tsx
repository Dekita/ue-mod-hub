import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, KeyRound, ListChecks, Lock, LogIn, MessageCircle, Package, ServerCrash, Settings2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ManagedGame, ModListPlan, ServerEntry } from '@shared/types';
import { Badge, Button, Checkbox, Dialog, EmptyState, IconButton, Input, confirm, toast } from '@/components/ui';
import type { IconComponent } from '@/components/ui';
import { ExternalLink, PlainText, SafeMarkdown } from '@/components/safe';
import { PlanDialog } from '@/components/mods/PlanDialog';
import { useCommandMutation } from '@/data';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import type { TFunction } from '@/i18n';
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
                    icon={ServerCrash}
                    title={t('servers.details.goneTitle')}
                    description={t('servers.details.goneBody')}
                    action={
                        <Button size="sm" onClick={onRefresh}>
                            {t('servers.refresh')}
                        </Button>
                    }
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

    return (
        <>
            <Dialog
                open={open}
                onOpenChange={onOpenChange}
                size="lg"
                dismissible={!join.isPending}
                media={server.splashUrl ? <ServerArt server={server} className="aspect-[21/9] max-h-[min(180px,24vh)] w-full shrink-0" logoClassName="size-14" /> : undefined}
                title={<PlainText text={server.name} />}
                description={<PlainText text={server.description} lines={3} />}
                footer={
                    <>
                        <JoinHint block={block} t={t} />
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={join.isPending}>
                            {t('common.close')}
                        </Button>
                        <Button variant="primary" icon={LogIn} onClick={onJoin} disabled={!!block || planList.isPending} loading={join.isPending}>
                            {t('servers.join.join')}
                        </Button>
                    </>
                }
            >
                <div className="flex flex-col gap-5">
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <Fact label={t('servers.facts.players')} highlight={isFull(server) ? 'warning' : undefined}>
                            {server.players === null ? t('common.unknown') : server.maxPlayers ? `${nf.format(server.players)} / ${nf.format(server.maxPlayers)}` : nf.format(server.players)}
                        </Fact>
                        <Fact label={t('servers.facts.version')}>{server.gameVersion ? <PlainText text={server.gameVersion} /> : t('common.unknown')}</Fact>
                        <Fact label={t('servers.facts.platform')}>{server.platform ? <PlainText text={server.platform} className="capitalize" /> : t('common.unknown')}</Fact>
                        <Fact label={t('servers.facts.access')}>
                            {server.hasPassword ? (
                                <span className="inline-flex items-center gap-1">
                                    <Lock className="size-3.5" aria-hidden />
                                    {t('servers.facts.password')}
                                </span>
                            ) : (
                                t('servers.facts.open')
                            )}
                        </Fact>
                    </dl>

                    {server.discordInvite ? (
                        <p className="flex items-center gap-2 text-sm">
                            <MessageCircle className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                            <ExternalLink href={server.discordInvite}>{t('servers.details.discord')}</ExternalLink>
                            <span className="text-xs text-fg-subtle">· {t('common.opensInBrowser')}</span>
                        </p>
                    ) : null}

                    {server.longDescription ? (
                        <section aria-labelledby={`${passwordId}-about`}>
                            <h3 id={`${passwordId}-about`} className="mb-1.5 text-2xs font-semibold tracking-wider text-fg-subtle uppercase">
                                {t('servers.details.about')}
                            </h3>
                            <div className="max-h-56 overflow-y-auto rounded-lg border border-line bg-surface-0/40 px-3 py-2 text-sm">
                                <SafeMarkdown source={server.longDescription} />
                            </div>
                        </section>
                    ) : null}

                    <section aria-labelledby={`${passwordId}-join`} className="flex flex-col gap-3">
                        <h3 id={`${passwordId}-join`} className="text-2xs font-semibold tracking-wider text-fg-subtle uppercase">
                            {t('servers.join.title')}
                        </h3>

                        {block === 'notFullGame' || block === 'invalidGame' ? (
                            <BlockNotice kind={block} game={game} />
                        ) : null}

                        <ol className="flex flex-col gap-2">
                            {needsMods ? (
                                <Step done={reviewed} icon={Package} title={t('servers.join.modsTitle')}>
                                    <p className="text-xs text-fg-muted">
                                        {server.requiredModCount
                                            ? t('servers.join.modsBody', { count: server.requiredModCount })
                                            : t('servers.join.modsOptionalOnly', { count: server.optionalModCount })}
                                    </p>
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <Button
                                            size="sm"
                                            variant={reviewed ? 'secondary' : 'primary'}
                                            icon={ListChecks}
                                            loading={planList.isPending}
                                            disabled={join.isPending || game.variant !== 'game' || !game.valid}
                                            onClick={() => planList.mutate({ gameId: game.id, source: { kind: 'server', serverId: server.id, includeOptional } })}
                                        >
                                            {reviewed ? t('servers.join.reviewAgain') : t('servers.join.review')}
                                        </Button>
                                        {server.optionalModCount > 0 ? (
                                            <label className="flex items-center gap-2 text-xs text-fg-muted">
                                                <Checkbox checked={includeOptional} onCheckedChange={(v) => setIncludeOptional(v === true)} />
                                                {t('servers.join.includeOptional', { count: server.optionalModCount })}
                                            </label>
                                        ) : null}
                                    </div>
                                </Step>
                            ) : null}

                            {server.hasPassword ? (
                                <Step done={usingSaved || password.length > 0} icon={KeyRound} title={t('servers.join.passwordTitle')}>
                                    {usingSaved ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-fg-muted">
                                                <CheckCircle2 className="size-3.5 shrink-0 text-success-ink" aria-hidden />
                                                {t('servers.join.savedPassword')}
                                            </p>
                                            <Button size="sm" variant="ghost" onClick={() => setReplaceSaved(true)}>
                                                {t('servers.join.useOther')}
                                            </Button>
                                            <Button size="sm" variant="ghost" onClick={() => void onForget()} loading={forget.isPending}>
                                                {t('servers.join.forget')}
                                            </Button>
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
                                                containerClassName="max-w-sm"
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
                                                <p id={`${passwordId}-err`} role="alert" className="text-xs text-danger-ink">
                                                    {t('servers.joinErrors.password')}
                                                </p>
                                            ) : null}
                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                                <label className="flex items-center gap-2 text-xs text-fg-muted">
                                                    <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                                                    {t('servers.join.remember')}
                                                </label>
                                                {server.hasSavedPassword ? (
                                                    <Button size="sm" variant="link" className="text-xs" onClick={() => setReplaceSaved(false)}>
                                                        {t('servers.join.useSaved')}
                                                    </Button>
                                                ) : null}
                                            </div>
                                        </div>
                                    )}
                                </Step>
                            ) : null}

                            <Step done={false} icon={LogIn} title={t('servers.join.joinTitle')}>
                                <p className="text-xs text-fg-muted">{t('servers.join.joinBody', { game: game.name })}</p>
                            </Step>
                        </ol>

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

function Fact({ label, children, highlight }: { label: string; children: ReactNode; highlight?: 'warning' }) {
    return (
        <div className="min-w-0 rounded-lg border border-line bg-surface-0/40 px-3 py-2">
            <dt className="text-2xs text-fg-subtle">{label}</dt>
            <dd className={cn('truncate text-sm font-medium tabular', highlight === 'warning' ? 'text-warning-ink' : 'text-fg')}>{children}</dd>
        </div>
    );
}

function Step({ done, icon: Icon, title, children }: { done: boolean; icon: IconComponent; title: string; children: ReactNode }) {
    return (
        <li className="flex gap-3 rounded-lg border border-line bg-surface-0/40 p-3">
            <div
                className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-full border',
                    done ? 'border-success/40 bg-success/15 text-success-ink' : 'border-line bg-surface-2 text-fg-muted',
                )}
            >
                {done ? <CheckCircle2 className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
            </div>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-fg">{title}</p>
                <div className="mt-0.5">{children}</div>
            </div>
        </li>
    );
}

function JoinHint({ block, t }: { block: ReturnType<typeof joinBlock>; t: TFunction }) {
    if (block !== 'needsPassword') return null;
    return <span className="mr-auto text-xs text-fg-muted">{t('servers.join.enterPassword')}</span>;
}

function BlockNotice({ kind, game }: { kind: 'notFullGame' | 'invalidGame'; game: ManagedGame }) {
    const { t } = useI18n();
    return (
        <div role="note" className="flex items-start gap-2.5 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-warning-ink">{kind === 'notFullGame' ? t('servers.joinErrors.notFullGame') : t('servers.joinErrors.invalidGame', { game: game.name })}</p>
                {kind === 'invalidGame' ? (
                    <Link to="/settings/games" className="text-xs umh-link">
                        {t('play.openGameSettings')}
                    </Link>
                ) : null}
            </div>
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
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger-ink" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-danger-ink">{title}</p>
                <p className="mt-0.5 text-xs break-words text-fg-muted selectable">{error.message}</p>
                {error.kind === 'invalidGame' ? (
                    <Button asChild size="sm" variant="link" className="mt-1 text-xs">
                        <Link to="/settings/games">
                            <Settings2 className="size-3.5" aria-hidden />
                            {t('play.openGameSettings')}
                        </Link>
                    </Button>
                ) : null}
            </div>
            {error.kind === 'gone' ? <Badge tone="danger">{t('servers.details.gone')}</Badge> : null}
        </div>
    );
}
