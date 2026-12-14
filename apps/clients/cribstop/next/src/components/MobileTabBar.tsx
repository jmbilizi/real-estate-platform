'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Users, Wrench } from 'lucide-react';

/**
 * The phone tab bar (#923): the three primary destinations and nothing else (stakeholder decision
 * 2026-11-24). Every tab points at an existing route. Account and the More menu are in the top bar
 * at every width. Saved is an item of the account panel for a signed-in user.
 */
export const MOBILE_TABS = [
  { id: 'homes', label: 'Homes', href: '/', icon: Home },
  { id: 'services', label: 'Services', href: '/services', icon: Wrench },
  { id: 'connect', label: 'Connect', href: '/connect', icon: Users },
] as const;

/**
 * The three primary destinations. The desktop header draws its tabs from this list (`NavBar`),
 * so the phone bar and the desktop header show the same labels and icons.
 */
export const PRIMARY_TABS = MOBILE_TABS;

/** Routes that draw their own sticky bottom action bar. The tab bar would stack on it. */
const HIDDEN_PREFIXES = ['/property/', '/listing/'];

/** Height of the bar above the home-indicator inset. */
const BAR_HEIGHT = '3.5rem';

function isActive(id: (typeof MOBILE_TABS)[number]['id'], pathname: string): boolean {
  switch (id) {
    case 'homes':
      return !['/services', '/connect', '/account'].some(
        (p) => pathname === p || pathname.startsWith(`${p}/`),
      );
    case 'services':
      return pathname.startsWith('/services');
    case 'connect':
      return pathname.startsWith('/connect');
    default:
      return false;
  }
}

/**
 * Fixed bottom navigation on phones. `md:hidden` keeps desktop unchanged. The spacer reserves the
 * bar's height at the end of the page so the footer, with its Real Broker disclosures, can scroll
 * clear of it. Dialogs (`z-dialog`) and the full-screen search sheet sit above the bar.
 */
export default function MobileTabBar() {
  const pathname = usePathname();
  if (HIDDEN_PREFIXES.some((p) => pathname.startsWith(p))) return null;

  return (
    <>
      <div
        aria-hidden="true"
        data-testid="mobile-tab-bar-spacer"
        className="bg-surface-alt md:hidden"
        style={{ height: `calc(${BAR_HEIGHT} + env(safe-area-inset-bottom, 0px))` }}
      />
      <nav
        aria-label="Primary"
        data-testid="mobile-tab-bar"
        className="mobile-tab-bar fixed inset-x-0 bottom-0 z-chrome border-t border-surface-border bg-white/95 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur md:hidden"
      >
        <ul className="grid h-14 grid-cols-3">
          {MOBILE_TABS.map((tab) => {
            const active = isActive(tab.id, pathname);
            const Icon = tab.icon;
            const label = (
              <>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-5 top-0 h-0.5 rounded-b-full bg-brand"
                  />
                )}
                <Icon className="h-6 w-6" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </>
            );
            const cls = `relative flex h-full min-h-11 w-full touch-manipulation flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors duration-150 active:bg-surface-alt ${
              active ? 'text-brand' : 'text-ink-muted hover:text-ink'
            }`;
            return (
              <li key={tab.id} className="min-w-0">
                <Link href={tab.href} aria-current={active ? 'page' : undefined} className={cls}>
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
