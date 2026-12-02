import type { Home } from 'lucide-react';
import type { FeatureKey } from '@/lib/firm/feature-shape';

/*
 * What an app declares about itself (docs/rfcs/0001-apps-platform.md). Pure and
 * client-safe: the registry of manifests is read by the navigation, the Apps
 * page and the tests, in the browser as well as on the server.
 */

/**
 * - `system`: screens over the records every app shares. Always on.
 * - `builtin`: first-party, in this repository, switched per firm when it has
 *   a `feature`, otherwise always on until phase 0 gives it a switch.
 * - `content`: data a firm imports (the law, rule sets), with no code of its own.
 * - `internal`: a firm's own software, acting through the API. Never in the
 *   registry: its manifest is the consent a partner approved (lib/apps/internal.ts).
 * - `connected`: software from outside, described by its maker's HTTPS manifest
 *   (lib/apps/connected-manifest.ts). Never in the registry: a firm's
 *   installations carry it.
 */
export type AppKind = 'system' | 'builtin' | 'content' | 'internal' | 'connected';

export type AppCategory =
  | 'workspace'
  | 'practice'
  | 'drafting'
  | 'clients'
  | 'finance'
  | 'firm'
  | 'integrations'
  | 'library';

/** The shared records an app works with: the system services, in plain words. */
export type DataKind =
  | 'clients'
  | 'matters'
  | 'subjects'
  | 'deliverables'
  | 'tasks'
  | 'calendar'
  | 'files'
  | 'time'
  | 'invoices'
  | 'expenses'
  | 'people'
  | 'library'
  | 'settings'
  | 'audit';

/**
 * How a disclosure is granted (docs/rfcs/0001-implementation-spec.md, 0.6).
 *
 * - `install`: it is what the app does, so installing grants it. When one
 *   widens on a built-in, the app's feature reports `needs_reconsent` and is
 *   off until a partner approves again.
 * - `call`: an optional path the app runs without. Its call sites ask
 *   `requireDisclosure` (lib/apps/disclosure-gate.ts), and a partner grants it
 *   on its own.
 */
export type DisclosureGate = 'install' | 'call';

/** Something that leaves the firm's instance, and where it goes. */
export interface Disclosure {
  /** Stable, kebab-case. A consent names it; never reuse one for another recipient. */
  id: string;
  /** The recipient, by name: "Anthropic (Claude)", "Your firm's Microsoft 365". */
  to: string;
  /** What is sent and when, in a sentence a partner can judge. */
  what: string;
  /** Why, when it isn't plain from `what`. */
  purpose?: string;
  /** How long the recipient keeps it. */
  retention?: string;
  /** Where the recipient holds it, when that is outside the Philippines. */
  location?: string;
  /**
   * The day this disclosure took its current form (YYYY-MM-DD). An
   * installation carried over from before installs existed counts as having
   * granted every disclosure dated on or before `GRANDFATHERED_ON`.
   */
  since: string;
  /** Absent: `install`. */
  gate?: DisclosureGate;
}

/** Where a content app's data comes from, which says whether a firm has imported it. */
export type ContentSource =
  | { type: 'code'; codeId: string }
  | { type: 'rules-of-court' }
  | { type: 'rule-sets'; ids: readonly string[] };

export interface AppManifest {
  /** Stable, kebab-case: 'corporate-secretary'. */
  id: string;
  name: string;
  kind: AppKind;
  category: AppCategory;
  icon: typeof Home;
  /** What it is for, in one or two sentences. */
  description: string;
  /**
   * The per-firm switch that turns it on, resolved by `resolveFeature`'s
   * three-level check. Absent: always on. Every page the app owns is gated on
   * it (lib/nav/pages.ts derives page `features` from here).
   */
  feature?: FeatureKey;
  /** The hrefs of the pages it adds, exactly as the page registry lists them. */
  pages: readonly string[];
  /** The shared records it reads or writes. */
  uses: readonly DataKind[];
  /**
   * The shared records it changes through lib/core, each one also in `uses`.
   * A person working in it holds `<kind>:read` for every use and
   * `<kind>:write` for each of these (`manifestScopes`, lib/apps/scopes.ts).
   */
  writes?: readonly DataKind[];
  /** What leaves the instance because of it. Empty: nothing does. */
  sendsOut: readonly Disclosure[];
  /** Whether a firm may uninstall it. Absent: every kind but `system`. */
  removable?: boolean;
  /** Apps it cannot run without; installing it needs them installed. */
  requires?: readonly string[];
  /** Installed for a new firm when it is provisioned. */
  preinstalled?: boolean;
  /**
   * The page paths it owns, as whole-segment prefixes: every page at or below
   * one 404s while the app is off (lib/apps/paths.ts, lib/apps/gate.ts).
   */
  routePrefixes?: readonly string[];
  /**
   * The directories under `app/api/` it owns, as whole-segment prefixes. Every
   * handler below one refuses with 404 `app_not_installed` while the app is
   * off; `npm run verify:app-gate` holds each one to it.
   */
  apiPrefixes?: readonly string[];
  /** The `/admin/[entity]` tables it owns, gated the same way (page and API). */
  adminEntities?: readonly string[];
  /** A content app's data (lib/apps/content.generated.ts). */
  content?: ContentSource;
}
