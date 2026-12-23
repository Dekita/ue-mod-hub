/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/safe/LazyMarkdown.tsx
* 
* SafeMarkdown, loaded on first use: react-markdown and its parser plugins are a large part of the
* bundle and only the About page and server details render Markdown.
* 
*/
import { Suspense, lazy } from 'react';
import type { SafeMarkdownProps } from './SafeMarkdown';
import { PlainText } from './PlainText';

const Impl = lazy(async () => ({ default: (await import('./SafeMarkdown')).SafeMarkdown }));

export function SafeMarkdown(props: SafeMarkdownProps) {
    // Until the renderer arrives, the text shows as plain text (never as markup).
    return (
        <Suspense fallback={<PlainText as="div" text={props.source ?? ''} preserveLines className={props.className} />}>
            <Impl {...props} />
        </Suspense>
    );
}
