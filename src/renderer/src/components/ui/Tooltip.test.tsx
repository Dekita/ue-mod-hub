/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/ui/Tooltip.test.tsx
*
* Tests that switching a tooltip off keeps the element it wraps: a line inside a status region
* that was mounted anew each time would be announced again.
*
*/
// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@/test/render';
import { Tooltip } from './Tooltip';

afterEach(cleanup);

describe('Tooltip', () => {
    it('keeps the same element when it is switched off and on', () => {
        let setDisabled: (disabled: boolean) => void = () => undefined;
        function Line() {
            const [disabled, set] = useState(true);
            setDisabled = set;
            return (
                <div role="status">
                    <Tooltip content="The whole sentence" disabled={disabled}>
                        <p tabIndex={0}>The whole sentence</p>
                    </Tooltip>
                </div>
            );
        }
        const { container } = render(<Line />);
        const line = container.querySelector('p');
        expect(line).not.toBeNull();
        // Switched off, it never opens.
        act(() => line?.focus());
        expect(document.querySelector('[role="tooltip"]')).toBeNull();
        act(() => line?.blur());
        act(() => setDisabled(false));
        expect(container.querySelector('p')).toBe(line);
        act(() => setDisabled(true));
        expect(container.querySelector('p')).toBe(line);
    });

    it('renders the child alone without a hint', () => {
        const { container } = render(
            <Tooltip content={null}>
                <button type="button">Plain</button>
            </Tooltip>,
        );
        expect(container.querySelector('button')?.hasAttribute('data-state')).toBe(false);
    });
});
