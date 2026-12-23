/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/main.tsx
* 
* Renderer entry point that installs the dev mock API when needed and mounts the React app.
* 
*/
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyFonts, lastAppliedFonts } from './theme/fonts';
import { applyTheme, lastAppliedTheme } from './theme/registry';
import './styles.css';

async function bootstrap() {
    // `yarn dev:web` runs in a plain browser without the preload bridge: use the in-memory mock.
    // The condition is statically false in production builds, so the mock is tree-shaken away.
    if (import.meta.env.DEV && !window.api) {
        const { installMockApi } = await import('./lib/mock-api');
        installMockApi();
    }
    // Paint with the last theme before settings arrive, so there is no colour flash on start.
    applyTheme(lastAppliedTheme());
    applyFonts(lastAppliedFonts());

    const root = document.getElementById('root');
    if (!root) throw new Error('root element missing');
    createRoot(root).render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
}

void bootstrap();
