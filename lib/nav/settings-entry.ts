import { Blocks, Settings } from 'lucide-react';
import type { NavPage } from './types';

/**
 * Personal settings as an area's registry lists it. Only the liaison shell
 * draws it in the sidebar; elsewhere it opens from the avatar menu, and this
 * entry lets the search bar and More find it.
 */
export function settingsEntry(section: string, href: string, sidebar = false): NavPage {
  return {
    section, label: 'Settings', icon: Settings, href, addedOn: '2026-08-22',
    ...(sidebar ? {} : { sidebar: false as const }),
    description: 'Your profile, password, theme and notifications.',
    keywords: ['profile', 'password', 'notifications', 'theme', 'account', 'my settings'],
  };
}

/** The day the Apps page shipped, so "New for you" introduces it. */
const APPS_PAGE = '2026-11-28';

/**
 * The Apps page as an area's registry lists it: every app in the firm's
 * Lumilex, what is on, and what each sends outside it (lib/apps/registry.ts).
 * Found by the search bar and More, like Settings.
 */
export function appsEntry(section: string, href: string): NavPage {
  return {
    section, label: 'Apps', icon: Blocks, href, addedOn: APPS_PAGE, sidebar: false,
    description: 'Every app in your firm’s Lumilex: which are on, what each one uses, and what it sends outside the firm.',
    keywords: ['apps', 'features', 'integrations', 'ai', 'privacy', 'what is on'],
  };
}
