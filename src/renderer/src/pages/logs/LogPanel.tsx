/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/logs/LogPanel.tsx
* 
* The tall log panel with its control row and status line, and the one-sentence message shown in its well.
* 
*/
import type { ReactNode } from 'react';
import { Panel } from '@/components/ui';

/** The tall panel: an optional control row, the dark log well, an optional status line. */
export function LogPanel({ controls, footer, children }: { controls?: ReactNode; footer?: ReactNode; children: ReactNode }) {
    return (
        <Panel padding="frame" className="flex min-h-[300px] flex-1 flex-col gap-2.5">
            {controls ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">{controls}</div> : null}
            <div className="relative min-h-[220px] flex-1">{children}</div>
            {footer ? <div className="flex items-center gap-3 px-1 text-xs text-muted">{footer}</div> : null}
        </Panel>
    );
}

/** Empty/missing-log states: one sentence in the well. */
export function InsetMessage({ children }: { children: ReactNode }) {
    return <div className="umh-inset absolute inset-0 flex items-center justify-center px-6 text-center text-base text-muted">{children}</div>;
}
