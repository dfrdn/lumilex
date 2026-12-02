import { z } from 'zod';
import { codeFileSchema } from './code';
import { ruleSetFileSchema } from './rule-set';
import { rulesOfCourtFileSchema } from './rules-of-court';
import { connectedManifestSchema } from '@/lib/apps/connected-manifest';
import { catalogSchema } from '@/lib/apps/catalog';

export { CODE_FORMAT, codeFileSchema, codeMetaSchema, type CodeFileShape } from './code';
export { CARRIED_OVER_FROM, CARRIED_OVER_IDS, RULE_SET_FORMAT, ruleDeadlineSchema, ruleSetFileSchema, type RuleSetFile } from './rule-set';
export { RULES_OF_COURT_FORMAT, rulesOfCourtFileSchema, type RulesOfCourtFile } from './rules-of-court';

/** The published JSON Schemas, at public/schemas/<name>.v1.json. */
export const PUBLISHED_SCHEMAS = {
  'rule-set': ruleSetFileSchema,
  code: codeFileSchema,
  'rules-of-court': rulesOfCourtFileSchema,
  // A connected app's manifest (docs/developers/manifest.md).
  'app-manifest': connectedManifestSchema,
  // A signed catalog of apps and content packs (docs/developers/catalog.md).
  catalog: catalogSchema,
} as const;

export type PublishedSchemaName = keyof typeof PUBLISHED_SCHEMAS;

/** The path a content file names in `$schema`. */
export function schemaPath(name: PublishedSchemaName): string {
  return `/schemas/${name}.v1.json`;
}

/** The JSON Schema text written to public/schemas/<name>.v1.json. */
export function jsonSchemaText(name: PublishedSchemaName): string {
  const schema = z.toJSONSchema(PUBLISHED_SCHEMAS[name], { target: 'draft-2020-12', io: 'input' });
  return `${JSON.stringify({ ...schema, $id: schemaPath(name), title: `Lumilex ${name} file, version 1` }, null, 2)}\n`;
}
