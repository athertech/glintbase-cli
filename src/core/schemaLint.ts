/**
 * Static lint of the schemas a project actually declares: OpenAPI / Swagger operations
 * and MCP tool `inputSchema`s found in manifest files. Every issue names the file and
 * the JSON location it came from. Nothing is inferred or synthesized: if no schema file
 * is found, the result says so and reports no issues.
 *
 * This checks schema hygiene only. It does not run an agent and does not measure how
 * any model behaves against these schemas.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export type SchemaLintRule =
  | 'missing-description'
  | 'missing-type'
  | 'no-required-list'
  | 'unit-mismatch'
  | 'numeric-name-string-type';

export interface SchemaLintIssue {
  file: string;
  location: string;
  rule: SchemaLintRule;
  message: string;
}

export interface SchemaLintSource {
  file: string;
  kind: 'openapi' | 'mcp-manifest';
  schemasChecked: number;
  propertiesChecked: number;
  parseError?: string;
}

export interface SchemaLintResult {
  target: string;
  method: string;
  sources: SchemaLintSource[];
  schemasChecked: number;
  propertiesChecked: number;
  issueCount: number;
  issuesByRule: Partial<Record<SchemaLintRule, number>>;
  issues: SchemaLintIssue[];
  note?: string;
}

const SPEC_FILES = ['openapi.json', 'swagger.json'];
const MANIFEST_FILES = ['mcp.json', 'manifest.json', join('mcp', 'manifest.json')];
const SEARCH_DIRS = ['', 'public', '.well-known', 'docs', 'static'];

/** Split a property name into lowercase word tokens (snake_case, kebab-case, camelCase). */
export function nameTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(t => t.toLowerCase());
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

const NUMERIC_NAME_TOKENS = new Set(['count', 'amount', 'limit', 'total', 'age', 'year', 'quantity', 'qty', 'offset']);

function lintProperty(
  file: string,
  location: string,
  name: string,
  def: any,
  required: boolean,
  issues: SchemaLintIssue[]
): void {
  if (!def || typeof def !== 'object') return;
  const description: string = typeof def.description === 'string' ? def.description : '';
  const tokens = new Set(nameTokens(name));
  const desc = words(description);

  if (!description.trim()) {
    issues.push({
      file,
      location,
      rule: 'missing-description',
      message: `${required ? 'Required' : 'Optional'} property '${name}' has no description.`,
    });
  }

  const hasType = def.type || def.$ref || def.anyOf || def.oneOf || def.allOf || def.enum || def.const !== undefined;
  if (!hasType) {
    issues.push({ file, location, rule: 'missing-type', message: `Property '${name}' declares no type, $ref, enum or composition.` });
  }

  const unitMismatch =
    ((tokens.has('cents') || tokens.has('cent')) && desc.has('dollars') && !desc.has('cents') && !desc.has('cent')) ||
    (tokens.has('dollars') && (desc.has('cents') || desc.has('cent')) && !desc.has('dollars')) ||
    (tokens.has('ms') && (desc.has('seconds') || desc.has('second')) && !desc.has('milliseconds') && !desc.has('millisecond')) ||
    ((tokens.has('sec') || tokens.has('secs') || tokens.has('seconds')) && (desc.has('milliseconds') || desc.has('millisecond')));
  if (unitMismatch) {
    issues.push({
      file,
      location,
      rule: 'unit-mismatch',
      message: `Property '${name}' names one unit but its description names another ("${description}").`,
    });
  }

  if (
    def.type === 'string' &&
    [...tokens].some(t => NUMERIC_NAME_TOKENS.has(t)) &&
    !def.pattern && !def.format && !def.enum
  ) {
    issues.push({
      file,
      location,
      rule: 'numeric-name-string-type',
      message: `Property '${name}' reads as a number but is typed string with no pattern, format or enum.`,
    });
  }
}

function resolveLocalRef(doc: any, schema: any): any {
  if (schema && typeof schema.$ref === 'string' && schema.$ref.startsWith('#/')) {
    const parts = schema.$ref.slice(2).split('/').map((p: string) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
    let node = doc;
    for (const p of parts) node = node?.[p];
    return node && typeof node === 'object' ? node : schema;
  }
  return schema;
}

/** Lint an object schema's properties. Returns the number of properties checked. */
function lintObjectSchema(file: string, base: string, schema: any, issues: SchemaLintIssue[]): number {
  if (!schema || typeof schema !== 'object' || !schema.properties || typeof schema.properties !== 'object') return 0;
  const props = Object.entries<any>(schema.properties);
  const required: string[] = Array.isArray(schema.required) ? schema.required : [];
  if (props.length > 0 && required.length === 0) {
    issues.push({
      file,
      location: base,
      rule: 'no-required-list',
      message: `Schema has ${props.length} properties and no 'required' list, so every property is optional. Confirm that is intended.`,
    });
  }
  for (const [name, def] of props) {
    lintProperty(file, `${base}.properties.${name}`, name, def, required.includes(name), issues);
  }
  return props.length;
}

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace']);

function lintOpenApi(file: string, doc: any, issues: SchemaLintIssue[]): { schemas: number; props: number } {
  let schemas = 0;
  let props = 0;
  for (const [path, item] of Object.entries<any>(doc?.paths || {})) {
    if (!item || typeof item !== 'object') continue;
    for (const [method, op] of Object.entries<any>(item)) {
      if (!HTTP_METHODS.has(method) || !op || typeof op !== 'object') continue;
      const base = `paths["${path}"].${method}`;
      const params = [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])];
      params.forEach((raw: any, i: number) => {
        const p = resolveLocalRef(doc, raw);
        if (!p || typeof p !== 'object' || !p.name) return;
        schemas++;
        props++;
        // OpenAPI puts the type on p.schema (3.x) or on p itself (Swagger 2).
        const def = { ...(p.schema ? resolveLocalRef(doc, p.schema) : p), description: p.description ?? p.schema?.description };
        lintProperty(file, `${base}.parameters[${i}] (${p.in || 'param'} '${p.name}')`, p.name, def, Boolean(p.required), issues);
      });
      const body = op.requestBody ? resolveLocalRef(doc, op.requestBody) : undefined;
      const bodySchema = body?.content?.['application/json']?.schema;
      if (bodySchema) {
        schemas++;
        props += lintObjectSchema(file, `${base}.requestBody`, resolveLocalRef(doc, bodySchema), issues);
      }
    }
  }
  return { schemas, props };
}

function lintManifest(file: string, doc: any, issues: SchemaLintIssue[]): { schemas: number; props: number } {
  let schemas = 0;
  let props = 0;
  const tools: any[] = Array.isArray(doc?.tools) ? doc.tools : [];
  tools.forEach((tool, i) => {
    const schema = tool?.inputSchema ?? tool?.input_schema;
    const label = `tools[${i}]${tool?.name ? ` ('${tool.name}')` : ''}.inputSchema`;
    if (!schema) {
      issues.push({ file, location: label, rule: 'missing-type', message: `Tool ${tool?.name ?? i} declares no inputSchema.` });
      return;
    }
    schemas++;
    props += lintObjectSchema(file, label, schema, issues);
  });
  return { schemas, props };
}

export function lintProjectSchemas(target = '.'): SchemaLintResult {
  const root = resolve(process.cwd(), target);
  const issues: SchemaLintIssue[] = [];
  const sources: SchemaLintSource[] = [];
  const seen = new Set<string>();

  const candidates: Array<{ path: string; kind: 'openapi' | 'mcp-manifest' }> = [];
  for (const dir of SEARCH_DIRS) {
    for (const f of SPEC_FILES) candidates.push({ path: join(root, dir, f), kind: 'openapi' });
    for (const f of MANIFEST_FILES) candidates.push({ path: join(root, dir, f), kind: 'mcp-manifest' });
  }

  for (const c of candidates) {
    if (seen.has(c.path) || !existsSync(c.path)) continue;
    seen.add(c.path);
    const rel = relative(root, c.path).replace(/\\/g, '/');
    let doc: any;
    try {
      doc = JSON.parse(readFileSync(c.path, 'utf-8'));
    } catch (err: any) {
      sources.push({ file: rel, kind: c.kind, schemasChecked: 0, propertiesChecked: 0, parseError: err.message });
      continue;
    }
    if (c.kind === 'openapi') {
      const r = lintOpenApi(rel, doc, issues);
      sources.push({ file: rel, kind: 'openapi', schemasChecked: r.schemas, propertiesChecked: r.props });
    } else if (Array.isArray(doc?.tools)) {
      const r = lintManifest(rel, doc, issues);
      sources.push({ file: rel, kind: 'mcp-manifest', schemasChecked: r.schemas, propertiesChecked: r.props });
    }
    // A manifest.json without a tools[] array (e.g. a web app manifest) is not a schema source.
  }

  const issuesByRule: Partial<Record<SchemaLintRule, number>> = {};
  for (const i of issues) issuesByRule[i.rule] = (issuesByRule[i.rule] || 0) + 1;
  const schemasChecked = sources.reduce((n, s) => n + s.schemasChecked, 0);
  const propertiesChecked = sources.reduce((n, s) => n + s.propertiesChecked, 0);

  return {
    target: root,
    method: 'Static lint of declared JSON schemas. No agent was run and no model behaviour was measured.',
    sources,
    schemasChecked,
    propertiesChecked,
    issueCount: issues.length,
    issuesByRule,
    issues,
    ...(sources.length === 0
      ? { note: `No openapi.json, swagger.json or MCP manifest with a tools[] array was found under ${SEARCH_DIRS.map(d => d || '.').join(', ')}. Nothing was linted.` }
      : {}),
  };
}
