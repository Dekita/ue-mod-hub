import { NavLink } from 'react-router-dom';
import type { ReactNode } from 'react';
import { hasServerBrowser } from '@/components/game/labels';
import { CogIcon } from '@/components/ui';
import { useActiveGame } from '@/data';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';

function NavItem({ to, children }: { to: string; children: ReactNode }) {
    return (
        <li className="flex">
            <NavLink
                to={to}
                className={({ isActive }) =>
                    cn(
                        'relative flex items-center px-1 text-[1rem] font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:-outline-offset-3',
                        'after:absolute after:-right-1.5 after:-bottom-[3px] after:-left-1.5 after:h-[5px] after:rounded-t-[3px] after:bg-acc-hi after:transition-opacity after:duration-150',
                        isActive ? 'text-acc-text after:opacity-100' : 'text-muted after:opacity-0 hover:text-heading',
                    )
                }
            >
                {children}
            </NavLink>
        </li>
    );
}

/** Plain text links with the settings gear on the right; the active link gets the accent bar. */
export function TopNav() {
    const t = useT();
    const { game } = useActiveGame();
    const servers = hasServerBrowser(game) && game?.variant !== 'server';
    return (
        <nav
            aria-label={t('nav.label')}
            className="relative z-20 flex h-[var(--nav-h)] shrink-0 items-center justify-between border-b-3 border-edge bg-[color-mix(in_oklab,var(--c-nav)_84%,transparent)] px-8"
        >
            <ul className="flex h-full gap-10 max-[900px]:gap-7">
                <NavItem to="/play">{t('nav.play')}</NavItem>
                <NavItem to="/mods">{t('nav.mods')}</NavItem>
                {servers ? <NavItem to="/servers">{t('nav.servers')}</NavItem> : null}
                <NavItem to="/about">{t('nav.about')}</NavItem>
                <NavItem to="/logs">{t('nav.logs')}</NavItem>
            </ul>
            <NavLink
                to="/settings"
                aria-label={t('nav.settings')}
                title={t('nav.settings')}
                className={({ isActive }) =>
                    cn(
                        'group -mr-1 grid size-11 place-items-center rounded-md transition-colors duration-150',
                        isActive ? 'text-acc-text' : 'text-muted hover:text-heading',
                    )
                }
            >
                <CogIcon className="size-[30px] transition-transform duration-300 ease-out group-hover:rotate-45 motion-reduce:transition-none" />
            </NavLink>
        </nav>
    );
}
