import { describe, it, expect } from 'vitest';
import { PRACTICE_AREA_KEYS } from '@/lib/firm/feature-shape';
import { appsOnFeature } from '@/lib/apps/install-unit';
import { practiceAreaAppIds, practiceAreasToInstall } from './practice-areas';

const ENTITLED = Object.fromEntries(PRACTICE_AREA_KEYS.map((k) => [k, true]));
const OFF = new Map(PRACTICE_AREA_KEYS.map((k) => [k as string, false]));
const NONE = new Set<string>();
const appsOf = (key: (typeof PRACTICE_AREA_KEYS)[number]) => appsOnFeature(key).map((a) => a.id);

describe('practiceAreasToInstall', () => {
  it('installs every entitled area on a first run, rows written or not', () => {
    expect(practiceAreasToInstall(ENTITLED, new Map(), NONE).install).toEqual([...PRACTICE_AREA_KEYS]);
    expect(practiceAreasToInstall(ENTITLED, OFF, NONE).install).toEqual([...PRACTICE_AREA_KEYS]);
  });

  it('finishes a run that stopped after registering the rows and installing some areas', () => {
    const [first, second, ...rest] = PRACTICE_AREA_KEYS;
    const enabled = new Map(OFF);
    enabled.set(first, true);
    const touched = new Set([...appsOf(first)]);
    const { install, leftOff } = practiceAreasToInstall(ENTITLED, enabled, touched);
    expect(install).toEqual([second, ...rest]);
    expect(leftOff).toEqual([]);
  });

  it('never puts back an area the firm removed', () => {
    const [removed, ...rest] = PRACTICE_AREA_KEYS;
    const { install, leftOff } = practiceAreasToInstall(ENTITLED, OFF, new Set(appsOf(removed)));
    expect(install).toEqual(rest);
    expect(leftOff).toEqual([removed]);
  });

  it('installs nothing the firm is not entitled to, and nothing already on', () => {
    const [notEntitled, alreadyOn, ...rest] = PRACTICE_AREA_KEYS;
    const enabled = new Map(OFF);
    enabled.set(alreadyOn, true);
    const { install } = practiceAreasToInstall({ ...ENTITLED, [notEntitled]: false }, enabled, NONE);
    expect(install).toEqual(rest);
    expect(practiceAreaAppIds({ ...ENTITLED, [notEntitled]: false }, enabled)).toEqual(rest.flatMap(appsOf));
  });

  it('installs nothing on a re-run of a completed provisioning', () => {
    const enabled = new Map(PRACTICE_AREA_KEYS.map((k) => [k as string, true]));
    const touched = new Set(PRACTICE_AREA_KEYS.flatMap(appsOf));
    expect(practiceAreasToInstall(ENTITLED, enabled, touched)).toEqual({ install: [], leftOff: [] });
  });
});
