import { describe, expect, it } from 'vitest';
import { appForAdminEntity, appForApiPath, appGateForPath, underPrefix } from './paths';

describe('underPrefix', () => {
  it('matches whole segments only', () => {
    expect(underPrefix('/dashboard/cases', '/dashboard/cases')).toBe(true);
    expect(underPrefix('/dashboard/cases/abc', '/dashboard/cases')).toBe(true);
    expect(underPrefix('/dashboard/casesx', '/dashboard/cases')).toBe(false);
    expect(underPrefix('/dashboard', '/dashboard/cases')).toBe(false);
  });
});

describe('appGateForPath', () => {
  it('names the practice area owning a page and everything below it', () => {
    expect(appGateForPath('/dashboard/cases')?.id).toBe('cases');
    expect(appGateForPath('/dashboard/cases/123')?.id).toBe('cases');
    expect(appGateForPath('/dashboard/corporations/calendar')?.id).toBe('corporate-secretary');
    expect(appGateForPath('/dashboard/trademarks/deadlines?x=1')?.id).toBe('trademarks');
    expect(appGateForPath('/dashboard/prospects/proposals/9')?.id).toBe('intake');
    expect(appGateForPath('/dashboard/library/codes/labor')?.id).toBe('library');
    expect(appGateForPath('/admin/liaison_tasks')?.id).toBe('liaison');
    expect(appGateForPath('/liaison/settings')?.id).toBe('liaison');
    expect(appGateForPath('/intake')?.id).toBe('intake');
    expect(appGateForPath('/admin/detail/trademarks/abc')?.id).toBe('trademarks');
    expect(appGateForPath('/admin/detail/liaison_tasks/7')?.id).toBe('liaison');
  });

  it('gates the pages of other switchable apps too, and nothing every firm has', () => {
    expect(appGateForPath('/dashboard')).toBeNull();
    expect(appGateForPath('/dashboard/matters/1')).toBeNull();
    expect(appGateForPath('/dashboard/partner/rules')).toBeNull();
    expect(appGateForPath('/admin/trademarksx')).toBeNull();
    expect(appGateForPath('/liaisonx')).toBeNull();
    expect(appGateForPath('/admin/detail/matters/abc')).toBeNull();
    expect(appGateForPath('/admin/detailx/trademarks/abc')).toBeNull();
  });
});

describe('appForApiPath', () => {
  it('takes a route file or a request path', () => {
    expect(appForApiPath('trademark/[id]/files')?.id).toBe('trademarks');
    expect(appForApiPath('app/api/corporation/[id]/route.ts')?.id).toBe('corporate-secretary');
    expect(appForApiPath('/api/corporation-calendar/redate')?.id).toBe('corporate-secretary');
    expect(appForApiPath('/api/public/intake')?.id).toBe('intake');
    expect(appForApiPath('/api/kb/backfill')?.id).toBe('library');
  });

  it('leaves the shared machinery ungated', () => {
    expect(appForApiPath('/api/court-rules')).toBeNull();
    expect(appForApiPath('/api/content-revisions')).toBeNull();
    expect(appForApiPath('/api/me/nav-counts')).toBeNull();
    expect(appForApiPath('/api/public/brand/x/logo')).toBeNull();
    expect(appForApiPath('/api/corporations')).toBeNull();
  });
});

describe('appForAdminEntity', () => {
  it('maps a table to its app, and leaves the rest alone', () => {
    expect(appForAdminEntity('trademarks')).toBe('trademarks');
    expect(appForAdminEntity('liaison_tasks')).toBe('liaison');
    expect(appForAdminEntity('transportation_zones')).toBe('liaison');
    expect(appForAdminEntity('matters')).toBeNull();
    expect(appForAdminEntity('__proto__')).toBeNull();
  });
});
