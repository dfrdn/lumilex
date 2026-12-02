import { describe, expect, it } from 'vitest';
import { ADOPTED, checkBoundary } from './boundary';

const rules = (file: string, text: string) => checkBoundary(file, text).map((h) => h.rule);

describe('the core boundary', () => {
  it('keeps Tasks adopted', () => {
    expect(ADOPTED.find((a) => a.app === 'tasks')?.paths).toEqual([
      'app/api/task', 'app/dashboard/tasks', 'components/detail/TaskDetail.tsx', 'app/api/entity-detail',
    ]);
  });

  it('holds a single adopted file, and the Tasks pages, to the rule', () => {
    const read = "await db.from('tasks').select('*').eq('notion_id', id);";
    expect(checkBoundary('components/detail/TaskDetail.tsx', read).map((h) => h.rule)).toEqual(['adopted-table']);
    expect(checkBoundary('app/dashboard/tasks/page.tsx', read).map((h) => h.rule)).toEqual(['adopted-table']);
    expect(checkBoundary('app/api/entity-detail/route.ts', read).map((h) => h.rule)).toEqual(['adopted-table']);
    expect(checkBoundary('components/detail/TaskDetailPane.tsx', read)).toEqual([]);
  });

  it('refuses an adopted app reaching its own table directly', () => {
    const route = "const { data } = await supabase.from('tasks').select('notion_id');";
    expect(rules('app/api/task/route.ts', route)).toEqual(['adopted-table']);
    expect(rules('app/dashboard/tasks/[id]/page.tsx', route)).toEqual(['adopted-table']);
  });

  it('leaves an adopted app its other tables, and other apps their own', () => {
    expect(rules('app/api/task/route.ts', "await db.from('matters').select('name');")).toEqual([]);
    expect(rules('app/api/matters/route.ts', "await db.from('tasks').select('name');")).toEqual([]);
  });

  it('refuses a /api/v1 handler that queries a core table, but not a bucket or the outbox', () => {
    expect(rules('app/api/v1/matters/route.ts', "ctx.db.from('matters').select('*')")).toEqual(['v1-table']);
    expect(rules('app/api/v1/files/route.ts', "db.storage.from('files').createSignedUrl(p, 60)")).toEqual([]);
    expect(rules('app/api/v1/events/route.ts', "getServiceDbForFirm(f).from('app_events').select('id')")).toEqual([]);
  });

  it('refuses lib/core importing a client module, statically or not', () => {
    expect(rules('lib/core/tasks.ts', "import { getSupabase } from '@/lib/supabase';")).toEqual(['core-import']);
    expect(rules('lib/core/tasks.ts', "import { getSupabaseServerAuthClient } from '@/lib/supabase-server';")).toEqual(['core-import']);
    expect(rules('lib/core/tasks.ts', "const m = await import('@/lib/supabase');")).toEqual(['core-import']);
    expect(rules('lib/core/tasks.ts', "import { getSupabaseServerAuthClient as x } from '@/lib/supabase-server-extra';")).toEqual([]);
  });

  it('allows the service client in lib/core only as storage, only in storage.ts', () => {
    expect(rules('lib/core/storage.ts', 'return { storage: getServiceDbForFirm(firmId).storage };')).toEqual([]);
    expect(rules('lib/core/storage.ts', "return getServiceDbForFirm(firmId).from('tasks');")).toEqual(['core-service-client']);
    expect(rules('lib/core/storage.ts', 'const db = getServiceDbForFirm(firmId); return db.storage;')).toEqual(['core-service-client']);
    expect(rules('lib/core/files.ts', 'getServiceDbForFirm(firmId).storage.from(b)')).toEqual(['core-service-client']);
  });

  it('follows the service client under an alias, a namespace or a dynamic import', () => {
    const aliased = "import { getServiceDbForFirm as svc } from '@/lib/tenancy/service-db';\nsvc(f).from('tasks').delete();";
    expect(rules('lib/core/tasks.ts', aliased)).toEqual(['core-service-client']);
    expect(rules('lib/core/storage.ts', aliased)).toEqual(['core-service-client']);
    expect(rules('lib/core/storage.ts', "import { getServiceDbForFirm as svc } from '@/lib/tenancy/service-db';\nsvc(f).storage;")).toEqual([]);

    const namespaced = "import * as sd from '@/lib/tenancy/service-db';\nsd.getServiceDbForFirm(f).from('tasks');";
    expect(rules('lib/core/tasks.ts', namespaced)).toEqual(['core-service-client', 'core-service-client']);
    expect(rules('lib/core/tasks.ts', "import * as sd from '../tenancy/service-db';\nsd['getServiceDbForFirm'](f);")).toContain('core-service-client');

    expect(rules('lib/core/tasks.ts', "const { getServiceDbForFirm: x } = await import('@/lib/tenancy/service-db');")).toEqual(['core-service-client']);
    expect(rules('lib/core/tasks.ts', "import { getServiceDbForFirm as svc } from '@/lib/tenancy/service-db';\nconst make = svc; make(f).from('tasks');")).toEqual(['core-service-client']);
  });

  it('leaves lib/core the module\'s other exports', () => {
    expect(rules('lib/core/files.ts', "import { firmStoragePath } from '@/lib/tenancy/service-db';\nfirmStoragePath(f, p);")).toEqual([]);
  });

  it('ignores files outside all three', () => {
    expect(rules('lib/queries/listing.ts', "import { getSupabase } from '@/lib/supabase'; db.from('tasks')")).toEqual([]);
  });
});
