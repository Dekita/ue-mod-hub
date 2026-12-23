/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/ConfirmDialog.tsx
* 
* Promise-based confirmation dialog driven by a small store and a confirm helper.
* 
*/
import type { ReactNode } from 'react';
import { create } from 'zustand';
import { useI18n } from '@/i18n';
import { BlockButton } from './Button';
import { Dialog } from './Dialog';

export interface ConfirmOptions {
    title: ReactNode;
    description?: ReactNode;
    /** Extra content under the description (e.g. a list of affected items). */
    body?: ReactNode;
    confirmLabel?: ReactNode;
    cancelLabel?: ReactNode;
    /** 'danger' colours the confirm block red; use for destructive actions. Otherwise it is the accent block. */
    tone?: 'default' | 'danger';
}

interface PendingConfirm extends ConfirmOptions {
    id: number;
    resolve: (value: boolean) => void;
}

const useConfirmStore = create<{ queue: PendingConfirm[] }>(() => ({ queue: [] }));
let nextId = 1;

/**
 * Asks the user to confirm. Resolves true on confirm, false on cancel/Esc.
 *
 *   if (await confirm({ title: t('…'), tone: 'danger' })) remove();
 *
 * Requires <ConfirmHost /> mounted once (App does this).
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => {
        useConfirmStore.setState((s) => ({ queue: [...s.queue, { ...options, id: nextId++, resolve }] }));
    });
}

function settle(id: number, value: boolean) {
    const item = useConfirmStore.getState().queue.find((q) => q.id === id);
    useConfirmStore.setState((s) => ({ queue: s.queue.filter((q) => q.id !== id) }));
    item?.resolve(value);
}

export function ConfirmHost() {
    const current = useConfirmStore((s) => s.queue[0]);
    return current ? <ConfirmView key={current.id} item={current} /> : null;
}

/** Mounted only while its item is pending: settling removes it from the queue, which unmounts it. */
function ConfirmView({ item }: { item: PendingConfirm }) {
    const { t } = useI18n();
    const close = (value: boolean) => settle(item.id, value);
    // Enter on a destructive prompt must not confirm it: focus starts on Cancel there.
    const danger = item.tone === 'danger';
    return (
        <Dialog
            open
            onOpenChange={(next) => (next ? undefined : close(false))}
            title={item.title}
            description={item.description}
            size="sm"
            footer={
                <>
                    <BlockButton size="sm" className="min-w-[132px]" title={item.cancelLabel ?? t('common.cancel')} onClick={() => close(false)} autoFocus={danger} />
                    <BlockButton
                        size="sm"
                        className="min-w-[132px]"
                        variant={danger ? 'danger' : 'accent'}
                        title={item.confirmLabel ?? t('common.confirm')}
                        onClick={() => close(true)}
                        autoFocus={!danger}
                    />
                </>
            }
        >
            {item.body}
        </Dialog>
    );
}
