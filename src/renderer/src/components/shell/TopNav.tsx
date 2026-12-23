/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/components/shell/TopNav.tsx
* 
* Top navigation bar with links to the main screens and the settings cog.
* 
*/
import { NavLink } from 'react-router-dom';
import type { ReactNode } from 'react';
import { CogIcon, Tooltip } from '@/components/ui';
import { useI18n } from '@/i18n';
import { JobsButton } from './Jobs';
import { UpdateNotice } from './UpdateNotice';

/** The current page's link: the accent text colour, lightening towards white on hover. */
const ACTIVE = 'aria-[current=page]:text-acc-text aria-[current=page]:hover:text-[color-mix(in_oklab,var(--c-acc-text)_55%,var(--c-heading))]';

function NavItem({ to, children, tip }: { to: string; children: ReactNode; tip: string }) {
    return (
        <li className="flex">
            <Tooltip content={tip} side="bottom">
                <NavLink
                    to={to}
                    // A plain string: the Tooltip's Slot merges className as text, so NavLink's function form would be
                    // stringified. NavLink marks the current page with aria-current="page" instead.
                    // Centred on the capitals, like the block buttons (styles.css › .umh-blk-title).
                    className={`relative block content-center px-1 [text-box:trim-both_cap_alphabetic] text-[1rem] font-semibold whitespace-nowrap text-muted transition-colors duration-150 hover:text-heading focus-visible:-outline-offset-3 ${ACTIVE}`}
                >
                    {children}
                </NavLink>
            </Tooltip>
        </li>
    );
}

/**
 * Plain text links (the active one in the accent text colour, lightening on hover like the others), running jobs in the centre, then the update notice and the settings gear on the right.
 * On a wide window the two sides are equal, so the jobs block sits in the window's centre. Under 1280px the five links
 * no longer fit in half of what the jobs block leaves: each side then takes what it needs and the links move closer.
 */
export function TopNav() {
    const { t } = useI18n();
    return (
        <nav
            aria-label={t('nav.label')}
            className="relative z-20 grid h-[var(--nav-h)] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 max-[1279px]:grid-cols-[auto_minmax(0,1fr)_minmax(0,auto)] border-b-3 border-edge bg-[color-mix(in_oklab,var(--c-nav)_84%,transparent)] px-8"
        >
            <ul className="flex h-full gap-10 max-[1100px]:gap-6 max-[900px]:gap-5">
                <NavItem to="/play" tip={t('tips.nav.play')}>{t('nav.play')}</NavItem>
                <NavItem to="/mods" tip={t('tips.nav.mods')}>{t('nav.mods')}</NavItem>
                <NavItem to="/collections" tip={t('tips.nav.collections')}>{t('nav.collections')}</NavItem>
                <NavItem to="/about" tip={t('tips.nav.about')}>{t('nav.about')}</NavItem>
                <NavItem to="/logs" tip={t('tips.nav.logs')}>{t('nav.logs')}</NavItem>
            </ul>
            <div className="flex justify-center">
                <JobsButton />
            </div>
            <div className="flex min-w-0 items-center justify-end gap-4">
                <UpdateNotice />
                <Tooltip title={t('nav.settings')} content={t('tips.nav.settings')} side="bottom" align="end">
                    <NavLink
                        to="/settings"
                        aria-label={t('nav.settings')}
                        className={`group -mr-1 grid size-11 place-items-center rounded-md text-muted transition-colors duration-150 hover:text-heading ${ACTIVE}`}
                    >
                        <CogIcon className="size-[30px] transition-transform duration-300 ease-out group-hover:rotate-45 motion-reduce:transition-none" />
                    </NavLink>
                </Tooltip>
            </div>
        </nav>
    );
}
