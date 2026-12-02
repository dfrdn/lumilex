import { describe, expect, it } from 'vitest';
import { EVENT_CATALOG, EVENT_OBJECTS, EVENT_TYPE_NAMES } from '@/lib/events/catalog';
import { RECORD_SOURCE, isRecordType } from './exists';

describe('the records core can check by id', () => {
  it('cover every kind of record an event is about', () => {
    for (const object of EVENT_OBJECTS) expect(isRecordType(object), object).toBe(true);
    expect(Object.keys(RECORD_SOURCE).sort()).toEqual([...EVENT_OBJECTS].sort());
  });

  it('ask the same read scope the event catalog names for each kind', () => {
    for (const type of EVENT_TYPE_NAMES) {
      const def = EVENT_CATALOG[type];
      expect(RECORD_SOURCE[def.object].scope, type).toBe(def.scope);
    }
  });

  it('are not fooled by a name that is only inherited', () => {
    expect(isRecordType('toString')).toBe(false);
  });
});
