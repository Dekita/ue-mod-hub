/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmPrompt.tsx
* 
* Shows the prompt for the first waiting nxm link: a collection's, a mod loader's, a game config's
* or a mod's (NxmCollectionDialog, NxmLoaderDialog, NxmConfigDialog, NxmModDialog; what they share
* is in NxmDialogShell).
* 
*/
import { useNxmStore } from '@/data';
import { NxmCollectionDialog } from './NxmCollectionDialog';
import { NxmConfigDialog } from './NxmConfigDialog';
import { NxmLoaderDialog } from './NxmLoaderDialog';
import { NxmModDialog } from './NxmModDialog';

/** Asks before acting on an nxm:// link. Nothing is downloaded until the user confirms. */
export function NxmPrompt() {
    const request = useNxmStore((s) => s.queue[0]);
    const waiting = useNxmStore((s) => s.queue.length - 1);
    if (!request) return null;
    if (request.collection) return <NxmCollectionDialog key={request.token} request={request} collection={request.collection} waiting={waiting} />;
    if (request.modloaderKind) return <NxmLoaderDialog key={request.token} request={request} kind={request.modloaderKind} waiting={waiting} />;
    if (request.gameConfig) return <NxmConfigDialog key={request.token} request={request} waiting={waiting} />;
    return <NxmModDialog key={request.token} request={request} waiting={waiting} />;
}
