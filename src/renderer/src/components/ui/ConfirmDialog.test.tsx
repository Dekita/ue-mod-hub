/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/ConfirmDialog.test.tsx
* 
* Tests for the confirm dialog, including which button has focus when it opens.
* 
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import { ConfirmHost, confirm } from './ConfirmDialog';

afterEach(() => cleanup());

const focusedLabel = () => document.activeElement?.querySelector('.umh-blk-title')?.textContent?.trim();

describe('confirm', () => {
    it('starts on Cancel for destructive prompts and on Confirm otherwise', async () => {
        render(<ConfirmHost />);
        let danger!: Promise<boolean>;
        await act(async () => {
            danger = confirm({ title: 'Delete?', tone: 'danger', confirmLabel: 'Delete', cancelLabel: 'Keep' });
        });
        expect(focusedLabel()).toBe('Keep');
        await act(async () => (document.activeElement as HTMLButtonElement).click());
        expect(await danger).toBe(false);

        let plain!: Promise<boolean>;
        await act(async () => {
            plain = confirm({ title: 'Continue?', confirmLabel: 'Go', cancelLabel: 'Back' });
        });
        expect(focusedLabel()).toBe('Go');
        await act(async () => (document.activeElement as HTMLButtonElement).click());
        expect(await plain).toBe(true);
    });
});
