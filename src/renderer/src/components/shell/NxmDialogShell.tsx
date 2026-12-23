/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/NxmDialogShell.tsx
*
* What every nxm link prompt shares: the dialog, its "more links waiting" note and Dismiss block, and
* taking the link off the queue. Also the game-config install two of the prompts offer.
*
*/
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { NxmRequest } from '@shared/types';
import { BlockButton, Dialog, toast } from '@/components/ui';
import { configText, confirmConfigInstall } from '@/components/game/configs/GameConfigsPanel';
import { invokeCommand, useCommandMutation, useNxmStore } from '@/data';
import { errorMessage } from '@/lib/api';
import { useI18n } from '@/i18n';

/**
 * The link a prompt is about. `close` takes it off the queue (the prompt is mounted only while its
 * request is queued, so that unmounts the dialog); `cancel` also tells main the link is not wanted.
 *
 * Main keeps a link until its download succeeded, and does not list it while it downloads. So after
 * `started` (an install job with the link runs) the prompt is gone, and it comes back when main lists
 * the link again because the job failed: through `nxm.received`, or here when it had failed already.
 * `failed` (nothing was started) keeps the prompt for another try, unless main no longer has the link.
 */
export function useNxmLink(request: NxmRequest) {
    const remove = useNxmStore((s) => s.remove);
    const add = useNxmStore((s) => s.add);
    const dismiss = useCommandMutation('nxm.dismiss', { errorToast: false });
    const close = () => remove(request.token);
    const cancel = () => {
        dismiss.mutate({ token: request.token });
        close();
    };
    const started = () => {
        close();
        invokeCommand('nxm.pending', undefined)
            .then(add)
            .catch(() => undefined);
    };
    const failed = () => {
        invokeCommand('nxm.pending', undefined)
            .then((pending) => (pending.some((r) => r.token === request.token) ? undefined : close()))
            .catch(() => undefined);
    };
    return { close, cancel, started, failed };
}

interface NxmDialogShellProps {
    title: string;
    description: string;
    /** Other links waiting behind this one. */
    waiting: number;
    /** An install was started: the dialog cannot be dismissed. */
    busy: boolean;
    /** Dismiss is off (defaults to `busy`). */
    dismissDisabled?: boolean;
    onCancel: () => void;
    /** The blocks after Dismiss. */
    actions: ReactNode;
    children: ReactNode;
}

export function NxmDialogShell({ title, description, waiting, busy, dismissDisabled = busy, onCancel, actions, children }: NxmDialogShellProps) {
    const { t } = useI18n();
    return (
        <Dialog
            open
            onOpenChange={(next) => (next ? undefined : onCancel())}
            dismissible={!busy}
            title={title}
            description={description}
            size="md"
            footer={
                <>
                    {waiting > 0 ? <span className="mr-auto pl-3 text-sm text-muted">{t('nxm.queued', { count: waiting })}</span> : null}
                    <BlockButton size="md" title={t('nxm.dismiss')} subtitle={t('nxm.dismissSub')} onClick={onCancel} disabled={dismissDisabled} />
                    {actions}
                </>
            }
        >
            {children}
        </Dialog>
    );
}

/**
 * Installing the link's file as a game config: fetches it, shows what the config is and what it makes
 * the app download and replace, and installs it only after the user agrees (an installed config is
 * never replaced without that). `onDone` runs once the link is used up, installed or declined;
 * `onFailed` after a failure, which leaves the prompt open to try again.
 */
export function useNxmConfigInstall(token: string, onDone: () => void, onFailed?: () => void) {
    const { t } = useI18n();
    const [isPending, setPending] = useState(false);
    const run = async () => {
        setPending(true);
        try {
            const info = await invokeCommand('nxm.inspectGameConfig', { token });
            if (await confirmConfigInstall(t, info)) {
                await invokeCommand('nxm.installGameConfig', { token, replace: info.exists });
                toast.success(t('configs.nxm.done', { name: configText(info.name) }));
            } else {
                await invokeCommand('nxm.discardGameConfig', { token }).catch(() => undefined);
            }
            onDone();
        } catch (error) {
            toast.error(errorMessage(error));
            setPending(false);
            onFailed?.();
        }
    };
    return { isPending, mutate: () => void run() };
}
