import ts from 'typescript';

/*
 * The core-module boundary (docs/rfcs/0001-implementation-spec.md, F3 and
 * F5): what `npm run verify:core-boundary` holds. Pure, so the negative
 * controls run in the unit suite; scripts/audit-core-boundary.ts is the IO.
 *
 * Three rules:
 *
 *   1. An app that has adopted lib/core reaches its records only through it.
 *      Its route and page files may not call `.from('<table>')` on the tables
 *      core serves it. ADOPTED only grows: an app comes off it by a decision
 *      written down, never by a rename that drops a path.
 *   2. /api/v1 handlers are adapters. No file under app/api/v1 reads or
 *      writes a table lib/core serves; each one hands its ApiContext to core.
 *   3. lib/core never drifts to the service role. It imports no Supabase
 *      client module, and the service client appears once, in
 *      lib/core/storage.ts, as `getServiceDbForFirm(…).storage` — the one
 *      thing RLS cannot serve, because the buckets have no `authenticated`
 *      policy. An alias, a namespace or a dynamic import of the service-db
 *      module counts as the service client too.
 */

export interface AdoptedApp {
  app: string;
  /** The tables lib/core serves this app; its files may not name them in `.from()`. */
  tables: readonly string[];
  /** Repository-relative directories or files, every file at or below each one held to rule 1. */
  paths: readonly string[];
  /** The day it adopted lib/core. */
  since: string;
}

export const ADOPTED: readonly AdoptedApp[] = [
  {
    app: 'tasks',
    tables: ['tasks'],
    paths: ['app/api/task', 'app/dashboard/tasks', 'components/detail/TaskDetail.tsx', 'app/api/entity-detail'],
    since: '2026-12-03',
  },
];

/** Every table a lib/core module reads or writes: what an /api/v1 handler may not touch itself. */
export const CORE_TABLES: readonly string[] = [
  'clients', 'matters', 'subject_status', 'deliverables', 'tasks', 'hearings', 'meetings',
  'files', 'dtr', 'invoices', 'invoice_payments', 'team',
];

export const V1_DIR = 'app/api/v1';
export const CORE_DIR = 'lib/core';
export const CORE_STORAGE_FILE = 'lib/core/storage.ts';

/** Client modules lib/core never imports: it is handed `ctx.db` and builds nothing of its own. */
export const FORBIDDEN_CORE_IMPORTS: readonly string[] = ['@/lib/supabase', '@/lib/supabase-server', '@/lib/supabase-browser'];

export interface BoundaryHit {
  rule: 'adopted-table' | 'v1-table' | 'core-import' | 'core-service-client';
  line: number;
  detail: string;
}

const under = (file: string, dir: string) => file === dir || file.startsWith(`${dir}/`);

function fromTables(source: ts.SourceFile): { table: string; line: number }[] {
  const out: { table: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'from' &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      // `.storage.from('bucket')` names a bucket, not a table.
      !(ts.isPropertyAccessExpression(node.expression.expression) && node.expression.expression.name.text === 'storage')
    ) {
      out.push({ table: node.arguments[0].text, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const SERVICE_DB_MODULE = /(^|\/)tenancy\/service-db$/;
const SERVICE_DB_EXPORT = 'getServiceDbForFirm';

/**
 * Every use of the service client in a file, however it is named: the bare
 * export, an alias (`import { getServiceDbForFirm as svc }`), a namespace
 * (`sd.getServiceDbForFirm`, `sd['getServiceDbForFirm']`), and a dynamic
 * import of the module. Only a direct call followed by `.storage` is `ok`;
 * any other reference — a namespace or dynamic import, or the function
 * passed around as a value — is not, because the gate could not follow it.
 */
function serviceClientUses(source: ts.SourceFile): { line: number; ok: boolean }[] {
  const out: { line: number; ok: boolean }[] = [];
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const names = new Set<string>([SERVICE_DB_EXPORT]);
  const namespaces = new Set<string>();
  const bindings = new Set<ts.Node>();

  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteralLike(stmt.moduleSpecifier) || !SERVICE_DB_MODULE.test(stmt.moduleSpecifier.text)) continue;
    const bound = stmt.importClause?.namedBindings;
    if (bound && ts.isNamespaceImport(bound)) {
      namespaces.add(bound.name.text);
      out.push({ line: lineOf(stmt), ok: false });
    } else if (bound && ts.isNamedImports(bound)) {
      for (const el of bound.elements) {
        if ((el.propertyName ?? el.name).text === SERVICE_DB_EXPORT) {
          names.add(el.name.text);
          bindings.add(el.name);
        }
      }
    }
  }

  const isNamespaceAccess = (node: ts.Node): boolean =>
    (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && namespaces.has(node.expression.text) && node.name.text === SERVICE_DB_EXPORT) ||
    (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && namespaces.has(node.expression.text));

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && (!ts.isStringLiteralLike(arg) || SERVICE_DB_MODULE.test(arg.text))) out.push({ line: lineOf(node), ok: false });
    } else if (ts.isCallExpression(node) && ((ts.isIdentifier(node.expression) && names.has(node.expression.text)) || isNamespaceAccess(node.expression))) {
      const parent = node.parent;
      const storageOnly = ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'storage';
      out.push({ line: lineOf(node), ok: storageOnly });
      node.arguments.forEach(visit);
      return;
    } else if (ts.isIdentifier(node) && names.has(node.text) && !bindings.has(node) && isValueReference(node)) {
      out.push({ line: lineOf(node), ok: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** An identifier used as a value, not a property name, an import specifier or a declaration. */
function isValueReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if ((ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.name === node) return false;
  return true;
}

function importsOf(source: ts.SourceFile): { spec: string; line: number }[] {
  const out: { spec: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    const spec =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
          ? node.arguments[0].text
          : null;
    if (spec) out.push({ spec, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** Every boundary breach in one file. `file` is repository-relative, with forward slashes. */
export function checkBoundary(file: string, text: string, adopted: readonly AdoptedApp[] = ADOPTED): BoundaryHit[] {
  const hits: BoundaryHit[] = [];
  const inCore = under(file, CORE_DIR);
  const inV1 = under(file, V1_DIR);
  const owners = adopted.filter((a) => a.paths.some((p) => under(file, p)));
  if (!inCore && !inV1 && owners.length === 0) return hits;

  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

  if (owners.length > 0 || inV1) {
    for (const { table, line } of fromTables(source)) {
      for (const owner of owners) {
        if (owner.tables.includes(table)) {
          hits.push({ rule: 'adopted-table', line, detail: `.from('${table}') in ${owner.app}, which reaches ${table} through lib/core` });
        }
      }
      if (inV1 && CORE_TABLES.includes(table)) {
        hits.push({ rule: 'v1-table', line, detail: `.from('${table}') in a /api/v1 handler; hand the ApiContext to lib/core` });
      }
    }
  }

  if (inCore) {
    for (const { spec, line } of importsOf(source)) {
      if (FORBIDDEN_CORE_IMPORTS.includes(spec)) {
        hits.push({ rule: 'core-import', line, detail: `imports ${spec}; lib/core is handed ctx.db and builds no client` });
      }
    }
    for (const use of serviceClientUses(source)) {
      if (file !== CORE_STORAGE_FILE) {
        hits.push({ rule: 'core-service-client', line: use.line, detail: `getServiceDbForFirm outside ${CORE_STORAGE_FILE}` });
      } else if (!use.ok) {
        hits.push({ rule: 'core-service-client', line: use.line, detail: 'getServiceDbForFirm for anything but a direct call\'s .storage' });
      }
    }
  }
  return hits;
}
