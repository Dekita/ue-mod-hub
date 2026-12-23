/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/shell/tray.ts
* 
* Controls the tray icon that exists only while the main window is minimized to the tray.
* 
* "Minimize to tray": the tray icon exists only while the main window is hidden in it.
* 
*/
import { Menu, Tray, nativeImage } from 'electron';
import type { BrowserWindow, NativeImage } from 'electron';
import { join } from 'node:path';

export function loadAppIcon(resourcesDir: string): NativeImage {
    const ico = join(resourcesDir, 'images', 'icon.ico');
    const png = join(resourcesDir, 'images', 'icon.png');
    const order = process.platform === 'win32' ? [ico, png] : [png, ico];
    for (const path of order) {
        const image = nativeImage.createFromPath(path);
        if (!image.isEmpty()) return image;
    }
    return nativeImage.createEmpty();
}

export class TrayController {
    private tray: Tray | null = null;

    constructor(
        private readonly icon: () => NativeImage,
        private readonly tooltip: string,
        private readonly onQuit: () => void,
    ) {}

    get active(): boolean {
        return this.tray !== null;
    }

    hideToTray(window: BrowserWindow): void {
        if (window.isDestroyed()) return;
        window.hide();
        if (this.tray) return;
        const tray = new Tray(this.icon());
        tray.setToolTip(this.tooltip);
        tray.setContextMenu(
            Menu.buildFromTemplate([
                { label: 'Show', click: () => this.restore(window) },
                { type: 'separator' },
                { label: 'Quit', click: () => this.onQuit() },
            ]),
        );
        tray.on('click', () => this.restore(window));
        tray.on('double-click', () => this.restore(window));
        this.tray = tray;
    }

    /** Shows, un-minimizes and focuses the window, and removes the tray icon. */
    restore(window: BrowserWindow): void {
        this.destroy();
        if (window.isDestroyed()) return;
        if (!window.isVisible()) window.show();
        if (window.isMinimized()) window.restore();
        window.focus();
    }

    destroy(): void {
        if (!this.tray) return;
        if (!this.tray.isDestroyed()) this.tray.destroy();
        this.tray = null;
    }
}
