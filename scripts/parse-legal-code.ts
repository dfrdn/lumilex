/**
 * Turn a code's text into data/codes/<code>.json, which
 * `npm run content:import -- <firm> --only codes` loads into each firm. Run
 * locally; sources are not committed.
 *
 *   npx tsx scripts/parse-legal-code.ts --code rcc --text ~/Downloads/ra11232-transcript.txt
 *   npx tsx scripts/parse-legal-code.ts --code labor --pdf ~/Downloads/labor-code-dole-2022.pdf
 *
 * The code's file must exist first with its `meta` and `app` blocks (copy
 * data/codes/rcc.json's head; docs/contributing-content.md): those are what
 * register the code, and a parse keeps them and rewrites only the provisions.
 *
 * --text: one paragraph per line with "=== PAGE n ===" markers (see
 * lib/codes/parse.ts); a code taken as enacted gets one version per
 * provision, its original text. --pdf: the DOLE edition of the Labor Code
 * (lib/codes/parse-dole.ts), whose footnotes give each article's history.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { parseSectionedCode, numberingGaps } from '@/lib/codes/parse';
import { laborVersions, parseDoleLaborCode, type PdfRun } from '@/lib/codes/parse-dole';
import type { CodeFile } from '@/lib/codes/data';
import { CODE_FORMAT, codeMetaSchema } from '@/lib/content/schema/code';
import { contentApp } from '@/lib/content/schema/common';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

type Head = Omit<CodeFile, 'provisions' | '$schema' | 'format'>;

/** The code's registration, from its committed file: meta, app and provenance. */
function head(code: string): Head {
  const path = `data/codes/${code}.json`;
  if (!existsSync(path)) {
    throw new Error(`${path} does not exist. Write it first with "format", "code", "provenance", "meta" and "app" (see docs/contributing-content.md).`);
  }
  const file = JSON.parse(readFileSync(path, 'utf8')) as Partial<CodeFile>;
  return {
    code,
    provenance: String(file.provenance ?? ''),
    meta: codeMetaSchema.parse(file.meta),
    app: contentApp.parse(file.app),
  };
}

/**
 * Every page's text runs, with their position and type size. Read with the
 * pdf.js build that pdf-parse already bundles, so the parser adds no
 * dependency; the committed data/codes/labor.json was made with pdfjs-dist,
 * so check a re-parse against it word for word before importing it.
 */
async function pdfRuns(path: string): Promise<PdfRun[][]> {
  type TextItem = { str: string; transform: number[]; width: number; height: number };
  type PdfJs = {
    getDocument(src: { data: Uint8Array; verbosity?: number }): {
      promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: TextItem[] }> }> }>;
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getDocument } = require('pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js') as PdfJs;
  const doc = await getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 }).promise;
  const pages: PdfRun[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    pages.push(content.items.flatMap((it) => ('str' in it ? [{ str: it.str, x: it.transform[4], y: it.transform[5], width: it.width, height: it.height }] : [])));
  }
  return pages;
}

function laborFile(pages: PdfRun[][]): CodeFile {
  const h = head('labor');
  const meta = h.meta;
  const articles = parseDoleLaborCode(pages);
  const gaps = numberingGaps(articles);
  if (gaps.length) console.warn(`labor: article numbers missing from the parse: ${gaps.join(', ')}`);
  return {
    $schema: '../../public/schemas/code.v1.json',
    format: CODE_FORMAT,
    ...h,
    provisions: articles.map((a) => ({
      number: a.number,
      formerNumber: a.formerNumber && a.formerNumber !== a.number ? a.formerNumber : null,
      heading: a.heading,
      text: a.text,
      path: a.path,
      status: 'in_force',
      versions: laborVersions(a, meta.enactedOn ?? '1974-05-01', meta.sourceUrl),
    })),
  };
}

function write(file: CodeFile) {
  mkdirSync('data/codes', { recursive: true });
  const out = `data/codes/${file.code}.json`;
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  console.log(`${out}: ${file.provisions.length} provisions`);
}

async function main() {
  const code = arg('code');
  const textPath = arg('text');
  const pdfPath = arg('pdf');
  if (code === 'labor' && pdfPath) return write(laborFile(await pdfRuns(pdfPath)));
  if (!code || !textPath) {
    console.error(`Usage: --code rcc --text <file> | --code labor --pdf <file>`);
    process.exit(1);
  }
  const h = head(code);
  const meta = h.meta;
  if (meta.unit !== 'section') throw new Error(`${code} is written in articles; its parser is not this one`);

  const provisions = parseSectionedCode(readFileSync(textPath, 'utf8'));
  const gaps = numberingGaps(provisions);
  if (gaps.length) throw new Error(`${code}: sections missing from the parse: ${gaps.join(', ')}`);

  const file: CodeFile = {
    $schema: '../../public/schemas/code.v1.json',
    format: CODE_FORMAT,
    ...h,
    provisions: provisions.map((p) => ({
      number: p.number,
      formerNumber: null,
      heading: p.heading,
      text: p.text,
      path: p.path,
      status: 'in_force',
      versions: [{
        seq: 0,
        change: 'original',
        number: p.number,
        heading: p.heading,
        text: p.text,
        effectiveOn: meta.effectiveOn,
        instrument: null,
        instrumentSection: null,
        approvedOn: meta.enactedOn,
        instrumentUrl: meta.sourceUrl,
        note: null,
      }],
    })),
  };

  write(file);
}

main().catch((err) => { console.error(err); process.exit(1); });
