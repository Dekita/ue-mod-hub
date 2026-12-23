/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/mods/PublishCollection.tsx
*
* Publishing a saved collection to Nexus Mods from its row: main is asked what would go in, the
* user confirms that (the account, the draft, what becomes public, the mods in and out, the adult
* mark), and only then the job starts. When the job is done the row's list is read again and a
* message offers the collection's page.
*
* Which collection is being published comes from the job itself (Job.subject), so the row shows it
* after a reload too.
*
*/
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CollectionPublishPreview, ManagedGame } from '@shared/types';
import { confirm, toast } from '@/components/ui';
import { openExternal } from '@/components/safe';
import { stripBidiControls } from '@/components/safe/entities';
import { collectionJob, commandQueryOptions, isJobActive, queryKeys, useCommandMutation, useJobs } from '@/data';
import { useI18n } from '@/i18n';

type Translate = ReturnType<typeof useI18n>['t'];

/** What the user agrees to: every line is something that happens, or does not, when they confirm. */
function PublishSummary({ preview, t }: { preview: CollectionPublishPreview; t: Translate }) {
    return (
        <ul className="flex flex-col gap-1 text-sm" data-testid="publish-summary">
            <li>{t('mods.collections.publishMods', { count: preview.modCount })}</li>
            {preview.offCount > 0 ? <li>{t('mods.collections.publishOff', { count: preview.offCount })}</li> : null}
            {preview.localCount > 0 ? <li>{t('mods.collections.publishLocal', { count: preview.localCount })}</li> : null}
            {preview.gone.length > 0 ? <li>{t('mods.collections.publishGone', { count: preview.gone.length, names: preview.gone.map(stripBidiControls).join(', ') })}</li> : null}
            {preview.unknownCount > 0 ? <li>{t('mods.collections.publishUnknown', { count: preview.unknownCount })}</li> : null}
            {preview.adult ? <li className="text-warning-ink">{t('mods.collections.publishAdult')}</li> : null}
            <li className="text-muted">{t('mods.collections.publishPublic')}</li>
            <li className="text-muted">{preview.published ? t('mods.collections.publishDraftRevision', { revision: preview.published.revision }) : t('mods.collections.publishDraft')}</li>
        </ul>
    );
}

/**
 * Publishing the game's saved collections. `publish(name)` asks main what would be sent, shows it
 * to confirm and starts the job on a yes; `busy(name)` is true from the press until the job ends.
 */
export function usePublishCollection(game: ManagedGame) {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const jobs = useJobs().data;
    const start = useCommandMutation('mods.publishCollection', { successToast: (_ref, args) => t('mods.collections.publishStarted', { name: stripBidiControls(args.name) }) });
    const preview = useCommandMutation('mods.publishPreview', {
        onSuccess: (result, args) => {
            const name = stripBidiControls(result.name);
            void confirm({
                title: t(result.published ? 'mods.collections.publishRevisionTitle' : 'mods.collections.publishTitle', { name }),
                description: t('mods.collections.publishBody', { account: stripBidiControls(result.account) }),
                body: <PublishSummary preview={result} t={t} />,
                confirmLabel: t('mods.collections.publishConfirm'),
            }).then((ok) => (ok ? start.mutate({ gameId: args.gameId, name: args.name }) : undefined));
        },
    });

    // A publish seen running here that then finished well: the list is read again (the row now
    // says where the collection is) and a message offers its page. It takes the place of the
    // job's own notice, which says the same without the button.
    const watched = useRef(new Set<string>());
    useEffect(() => {
        for (const job of jobs ?? []) {
            if (job.subject?.kind !== 'collection' || job.subject.gameId !== game.id) continue;
            if (isJobActive(job)) {
                watched.current.add(job.id);
                continue;
            }
            if (!watched.current.delete(job.id) || job.state !== 'done') continue;
            const name = job.subject.name;
            void queryClient.invalidateQueries({ queryKey: queryKeys.all('mods.collections') });
            void queryClient
                .fetchQuery({ ...commandQueryOptions('mods.collections', { gameId: game.id }), staleTime: 0 })
                .then((list) => {
                    const published = list.find((c) => c.info.name.toLowerCase() === name.trim().toLowerCase())?.published;
                    if (!published) return;
                    toast.success(t('mods.collections.published', { name: stripBidiControls(name), revision: published.revision }), {
                        description: t('mods.collections.publishedHint'),
                        duration: 12_000,
                        id: `notice-${job.id}`,
                        action: { label: t('mods.collections.openPublished'), onClick: () => void openExternal(published.url) },
                    });
                })
                .catch(() => undefined);
        }
    }, [jobs, game.id, queryClient, t]);

    return {
        publish: (name: string) => preview.mutate({ gameId: game.id, name }),
        busy: (name: string): boolean =>
            (preview.isPending && preview.variables?.name === name) || (start.isPending && start.variables?.name === name) || collectionJob(jobs ?? [], game.id, name) !== null,
    };
}
