/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/onboarding/DoneStep.tsx
* 
* Renders the closing onboarding step that shows the games that are ready.
* 
*/
import { FrameBox } from '@/components/ui';
import { GameArt } from '@/components/game/GameArt';
import { gameDisplayName } from '@/components/game/labels';
import { useGames } from '@/data';
import { useI18n } from '@/i18n';

/** The closing screen: the games that are ready. */
export function DoneStep() {
    const { t } = useI18n();
    const games = useGames().data ?? [];
    return (
        <>
            <p className="leading-relaxed text-text">{t('onboarding.done.description')}</p>
            {games.length ? (
                <ul className="flex flex-wrap gap-x-[22px] gap-y-4 py-1">
                    {games.slice(0, 6).map((g) => (
                        <li key={g.id} className="flex w-[148px] flex-col gap-2">
                            <FrameBox className="aspect-video w-full">
                                <GameArt gameKey={g.gameKey} name={g.name} className="size-full" />
                            </FrameBox>
                            <span className="line-clamp-2 text-sm leading-snug font-bold text-heading">
                                {gameDisplayName(g, t)}
                            </span>
                        </li>
                    ))}
                </ul>
            ) : null}
        </>
    );
}
