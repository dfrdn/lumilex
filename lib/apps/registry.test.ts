import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { APPS, APP_CATEGORIES, SYSTEM_DISCLOSURES, appById, appForPage, disclosureGate, pageFeatures } from './registry';
import { ENTITY_APP, appGateForPath } from './paths';
import { ENTITY_CONFIGS } from '@/lib/admin/entity-config';
import { appsOnFeature, installUnit, isSwitchable } from './install-unit';
import { ALL_PAGES } from '@/lib/nav/pages';
import { AI_FEATURE_KEYS, FEATURE_KEYS, PRACTICE_AREA_KEYS } from '@/lib/firm/feature-shape';
import { NEVER_GRANTABLE, manifestScopes } from './scopes';

/**
 * Keys added after installs began: no firm had one switched on by the
 * operator, so there was nothing to carry over. Each is registered switched
 * off by its own migration.
 */
const BORN_AFTER_INSTALLS: readonly string[] = ['api_access', 'connected_apps'];

describe('the app registry', () => {
  it('gives every app its own id', () => {
    const ids = APPS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts every page in exactly one app', () => {
    const owners = new Map<string, string[]>();
    for (const app of APPS) for (const href of app.pages) owners.set(href, [...(owners.get(href) ?? []), app.id]);
    for (const [href, apps] of owners) expect(apps, href).toHaveLength(1);
    for (const page of ALL_PAGES) expect(appForPage(page.href)?.id, page.href).toBeDefined();
  });

  it('names only pages the page registry has', () => {
    const hrefs = new Set(ALL_PAGES.map((p) => p.href));
    for (const app of APPS) for (const href of app.pages) expect(hrefs.has(href), `${app.id} ${href}`).toBe(true);
  });

  it('gives every feature key to at least one app', () => {
    const switched = new Set(APPS.map((a) => a.feature).filter(Boolean));
    for (const key of FEATURE_KEYS) expect(switched.has(key), key).toBe(true);
  });

  it('gates exactly the pages that were gated before the registry, and the practice areas', () => {
    // The page list's own `features` fields, as they stood when the registry
    // took them over, then each practice area's pages under its own switch
    // (RFC 0001 phase 0c). A page newly gated or ungated here is a behaviour change.
    const before: Record<string, string> = {
      '/dashboard/drafting': 'drafting',
      '/dashboard/search': 'ai_search',
      '/dashboard/affidavit-review': 'ai_analysis',
      '/dashboard/red-team': 'red_team',
      '/dashboard/issuances': 'issuances',
      '/admin/integrations': 'sharepoint',
      '/admin/portal-users': 'portal',
      '/liaison': 'liaison',
      '/liaison/my-errands': 'liaison',
      '/liaison/schedule': 'liaison',
      '/dashboard/liaison-schedule': 'liaison',
      '/admin/liaison-command': 'liaison',
      '/admin/liaison_tasks': 'liaison',
      '/finance/liaison-errand-costs': 'liaison',
      '/finance/transportation-tariff': 'liaison',
      '/dashboard/cases': 'cases',
      '/dashboard/corporations': 'corporate_secretary',
      '/dashboard/trademarks': 'trademarks',
      '/admin/trademarks': 'trademarks',
      '/dashboard/prospects': 'intake',
      '/dashboard/prospects/proposals': 'intake',
      '/dashboard/prospects/scope-library': 'intake',
      '/admin/prospects': 'intake',
      '/dashboard/library': 'library',
      // Suggestions from connected apps' agents (RFC 0001 phase 2c), born gated.
      '/dashboard/suggestions': 'connected_apps',
    };
    for (const page of ALL_PAGES) {
      expect(page.features, page.href).toEqual(before[page.href] ? [before[page.href]] : undefined);
      expect(pageFeatures(page.href), page.href).toEqual(page.features);
    }
  });

  it('says where firm content goes for every switch that sends it out', () => {
    for (const app of APPS) {
      if (app.feature && (AI_FEATURE_KEYS as readonly string[]).includes(app.feature)) {
        expect(app.sendsOut.length, app.id).toBeGreaterThan(0);
      }
      if (app.feature === 'sharepoint' || app.feature === 'docx_pdf') {
        expect(app.sendsOut.map((d) => d.to).join(' '), app.id).toMatch(/Microsoft/);
      }
    }
  });

  it('keeps system and content apps off the switches', () => {
    for (const app of APPS.filter((a) => a.kind !== 'builtin')) expect(app.feature, app.id).toBeUndefined();
    for (const app of APPS.filter((a) => a.kind === 'content')) expect(app.pages, app.id).toHaveLength(0);
  });

  it('files every app under a category the Apps page shows', () => {
    const shown = new Set(APP_CATEGORIES.map((c) => c.id));
    for (const app of APPS) expect(shown.has(app.category), app.id).toBe(true);
  });

  it('says, for everything that sends data out, how the firm agreed to it', () => {
    for (const app of APPS.filter((a) => a.sendsOut.length > 0)) {
      if (app.feature) continue;
      expect(SYSTEM_DISCLOSURES[app.id], `${app.id} sends data out with no switch and no reason`).toBeTruthy();
    }
    for (const id of Object.keys(SYSTEM_DISCLOSURES)) {
      const app = APPS.find((a) => a.id === id);
      expect(app && app.sendsOut.length > 0 && !app.feature, `${id} needs no SYSTEM_DISCLOSURES entry`).toBe(true);
    }
  });

  it('gives every disclosure a stable id, a date and a gate', () => {
    for (const app of APPS) {
      for (const d of app.sendsOut) {
        expect(d.id, app.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        expect(d.since, `${app.id} ${d.id}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(['install', 'call']).toContain(disclosureGate(d));
      }
    }
    // Within one install, one id means one disclosure.
    for (const app of APPS) {
      const seen = new Map<string, string>();
      for (const d of installUnit(app.id).flatMap((a) => a.sendsOut)) {
        const body = JSON.stringify([d.to, d.what, d.location ?? '', d.purpose ?? '', d.retention ?? '']);
        if (seen.has(d.id)) expect(seen.get(d.id), `${app.id} ${d.id}`).toBe(body);
        seen.set(d.id, body);
      }
    }
  });

  it('checks every call-gated disclosure where it is sent', () => {
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) sources.push(readFileSync(full, 'utf8'));
      }
    };
    walk(join(process.cwd(), 'app'));
    walk(join(process.cwd(), 'lib'));
    const calls = sources.join('\n').match(/requireDisclosure\([^)]*\)/g) ?? [];
    for (const app of APPS) {
      for (const d of app.sendsOut.filter((x) => disclosureGate(x) === 'call')) {
        expect(calls.some((c) => c.includes(`'${app.id}'`) && c.includes(`'${d.id}'`)), `${app.id} ${d.id}`).toBe(true);
      }
    }
  });

  it('installs apps in disjoint units that cover every switchable app', () => {
    const owner = new Map<string, string>();
    for (const app of APPS.filter(isSwitchable)) {
      const unit = installUnit(app.id).map((a) => a.id);
      expect(unit, app.id).toContain(app.id);
      const key = unit.join(',');
      for (const id of unit) {
        if (owner.has(id)) expect(owner.get(id), id).toBe(key);
        owner.set(id, key);
      }
      expect(appsOnFeature(app.feature!).map((a) => a.id)).toEqual(unit);
    }
    expect([...owner.keys()].sort()).toEqual(APPS.filter((a) => a.feature).map((a) => a.id).sort());
  });

  it('carries every enabled switch over to exactly the registry’s apps', () => {
    // The backfill in 20261128_app_installations.sql is a SQL values list; it
    // must name each feature-bearing app under its own key, and nothing else.
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261128_app_installations.sql'), 'utf8');
    const block = sql.slice(sql.indexOf('with feature_apps'), sql.indexOf('carried as'));
    const pairs = [...block.matchAll(/\('([a-z_]+)', '([a-z0-9-]+)'\)/g)].map((m) => `${m[1]} ${m[2]}`).sort();
    const expected = APPS.filter((a) => a.feature && !a.preinstalled && !BORN_AFTER_INSTALLS.includes(a.feature))
      .map((a) => `${a.feature} ${a.id}`).sort();
    expect(pairs).toEqual(expected);
  });

  it('carries every practice area over to exactly the registry’s apps', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261129_practice_area_apps.sql'), 'utf8');
    const block = sql.slice(sql.indexOf('with feature_apps'), sql.indexOf('carried as'));
    const pairs = [...block.matchAll(/\('([a-z_]+)', '([a-z0-9-]+)'\)/g)].map((m) => `${m[1]} ${m[2]}`).sort();
    const expected = APPS.filter((a) => a.preinstalled).map((a) => `${a.feature} ${a.id}`).sort();
    expect(pairs).toEqual(expected);
    for (const key of PRACTICE_AREA_KEYS) expect(sql, key).toContain(`'${key}', true`);
  });
});

describe('the practice areas', () => {
  const areas = APPS.filter((a) => a.preinstalled);

  it('are exactly the preinstalled apps, one per practice-area key, and none reaches a model', () => {
    expect(areas.map((a) => a.feature).sort()).toEqual([...PRACTICE_AREA_KEYS].sort());
    for (const app of areas) {
      expect(app.kind, app.id).toBe('builtin');
      expect(isSwitchable(app), app.id).toBe(true);
      expect((AI_FEATURE_KEYS as readonly string[]).includes(app.feature!), app.id).toBe(false);
      expect(installUnit(app.id).map((a) => a.id), app.id).toEqual([app.id]);
    }
  });

  it('send nothing out by being installed', () => {
    for (const app of areas) {
      for (const d of app.sendsOut) expect(disclosureGate(d), `${app.id} ${d.id}`).toBe('call');
    }
  });

  it('own API directories that exist, and no two apps share one', () => {
    const owner = new Map<string, string>();
    for (const app of APPS) {
      for (const prefix of app.apiPrefixes ?? []) {
        expect(statSync(join(process.cwd(), 'app/api', prefix)).isDirectory(), `${app.id} ${prefix}`).toBe(true);
        expect(owner.has(prefix), `${prefix} owned twice`).toBe(false);
        owner.set(prefix, app.id);
      }
    }
    for (const [a, appA] of owner) {
      for (const [b, appB] of owner) {
        if (a !== b && appA !== appB) expect(`${b}/`.startsWith(`${a}/`), `${a} contains ${b}`).toBe(false);
      }
    }
  });

  it('cover every page they list, and only apps with a switch have prefixes', () => {
    for (const app of APPS) {
      if (!app.feature) {
        expect(app.routePrefixes, app.id).toBeUndefined();
        expect(app.apiPrefixes, app.id).toBeUndefined();
        expect(app.adminEntities, app.id).toBeUndefined();
      }
    }
    for (const app of areas) {
      expect(app.apiPrefixes?.length, app.id).toBeGreaterThan(0);
      for (const href of app.pages) expect(appGateForPath(href)?.id, `${app.id} ${href}`).toBe(app.id);
    }
  });

  it('own only admin tables the admin surface has', () => {
    for (const [entity, appId] of Object.entries(ENTITY_APP)) {
      expect(ENTITY_CONFIGS[entity], entity).toBeDefined();
      expect(appById(appId)?.feature, entity).toBeDefined();
    }
  });

  it('carry the law the Library shows', () => {
    for (const app of APPS.filter((a) => a.kind === 'content' && a.uses.includes('library'))) {
      expect(app.requires, app.id).toEqual(['library']);
    }
  });
});

describe('the scopes a built-in works under in lib/core', () => {
  it('cover every record each app uses, and every record it writes', () => {
    for (const app of APPS) {
      const scopes = manifestScopes(app);
      for (const kind of app.uses) {
        if (NEVER_GRANTABLE.includes(kind)) continue;
        expect(scopes, `${app.id} uses ${kind}`).toContain(`${kind}:read`);
      }
      for (const kind of app.writes ?? []) {
        expect(app.uses, `${app.id} writes ${kind}`).toContain(kind);
        expect(scopes, `${app.id} writes ${kind}`).toContain(`${kind}:write`);
      }
    }
  });

  it('give Tasks its write, and no app a write it does not declare', () => {
    expect(manifestScopes(appById('tasks')!)).toEqual(['matters:read', 'tasks:read', 'tasks:write']);
    for (const app of APPS) {
      const writes = manifestScopes(app).filter((s) => s.endsWith(':write'));
      expect(writes, app.id).toEqual((app.writes ?? []).map((k) => `${k}:write`));
    }
  });
});
