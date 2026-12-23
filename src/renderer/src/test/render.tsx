/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/test/render.tsx
* 
* Minimal render helper for jsdom tests, using react-dom and React's own act().
* 
*/
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/Tooltip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; container: HTMLElement }[] = [];

export function render(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    // Like the app root: controls with tooltips need the provider.
    act(() => root.render(<TooltipProvider>{ui}</TooltipProvider>));
    const entry = { root, container };
    mounted.push(entry);
    return {
        container,
        unmount: () => {
            act(() => root.unmount());
            container.remove();
        },
    };
}

export function cleanup(): void {
    for (const { root, container } of mounted.splice(0)) {
        act(() => root.unmount());
        container.remove();
    }
}

export { act };
