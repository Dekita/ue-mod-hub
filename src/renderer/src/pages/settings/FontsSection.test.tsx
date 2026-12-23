/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/pages/settings/FontsSection.test.tsx
* 
* Tests for the font dropdown options, rendering each font name in its own typeface.
* 
*/
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@/test/render';
import { fontOptions } from './FontsSection';

afterEach(cleanup);

const labels = (options: ReturnType<typeof fontOptions>) => {
    const { container } = render(
        <ul>
            {options.map((o) => (
                <li key={o.value} data-value={o.value}>
                    {o.label}
                </li>
            ))}
        </ul>,
    );
    return [...container.querySelectorAll('li')].map((li) => ({ value: li.dataset.value, text: li.textContent, font: li.querySelector('span')?.style.fontFamily ?? null }));
};

describe('fontOptions', () => {
    it('lists only the bundled fonts, each drawn in its own font', () => {
        const text = labels(fontOptions('text', 'Same as text font'));
        expect(text.map((o) => o.text)).toEqual(['Lexend', 'Source Sans 3', 'Lexend Deca', 'Atkinson Hyperlegible', 'Nunito']);
        expect(text.find((o) => o.value === 'nunito')?.font).toContain('Nunito');
        expect(text.find((o) => o.value === 'atkinson-hyperlegible')?.font).toContain('Atkinson Hyperlegible Next');
    });

    it('starts the heading list with "Same as text font"', () => {
        const heading = labels(fontOptions('heading', 'Same as text font'));
        expect(heading[0]).toEqual({ value: 'same', text: 'Same as text font', font: null });
        expect(heading.slice(1).map((o) => o.value)).toEqual(['lexend', 'source-sans-3', 'lexend-deca', 'atkinson-hyperlegible', 'nunito']);
    });
});
