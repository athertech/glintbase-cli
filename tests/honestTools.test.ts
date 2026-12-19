/**
 * The replacement tools report only what they read or requested. These tests pin that:
 * no synthesized schemas, no invented status codes, estimates labelled as estimates.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { lintProjectSchemas, nameTokens } from '../src/core/schemaLint.js';
import { measureDocSize } from '../src/core/docSize.js';
import { auditCanaryRoutes } from '../src/core/security/canaryAuditor.js';
import { verifyAgentAuth } from '../src/core/security/authVerifier.js';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'glintbase-honest-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('schema lint', () => {
  it('reports nothing, with a note, when no schema file exists', () => {
    const empty = mkdtempSync(join(tmpdir(), 'glintbase-empty-'));
    try {
      const res = lintProjectSchemas(empty);
      expect(res.sources).toEqual([]);
      expect(res.issueCount).toBe(0);
      expect(res.note).toMatch(/Nothing was linted/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('lints declared OpenAPI operations and MCP tool schemas with file + location', () => {
    const root = join(dir, 'schemas');
    mkdirSync(join(root, 'public'), { recursive: true });
    writeFileSync(join(root, 'openapi.json'), JSON.stringify({
      openapi: '3.1.0',
      info: { title: 't', version: '1' },
      paths: {
        '/items/{page}': {
          get: {
            parameters: [
              { name: 'page', in: 'path', required: true, description: 'Page number', schema: { type: 'integer' } },
              { name: 'limit', in: 'query', schema: { type: 'string' } },
            ],
          },
          post: {
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Charge' } } } },
          },
        },
      },
      components: {
        schemas: {
          Charge: {
            type: 'object',
            properties: {
              amount_cents: { type: 'integer', description: 'Amount in dollars' },
              timeout_ms: { type: 'integer', description: 'Timeout in milliseconds' },
            },
          },
        },
      },
    }));
    writeFileSync(join(root, 'public', 'mcp.json'), JSON.stringify({
      tools: [{ name: 'get_item', inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Item id' } }, required: ['id'] } }],
    }));

    const res = lintProjectSchemas(root);
    expect(res.sources.map(s => s.file).sort()).toEqual(['openapi.json', 'public/mcp.json']);
    const rules = res.issues.map(i => `${i.rule}@${i.location}`);

    // 'page' must not trip the number-like rule (old substring rule matched 'age').
    expect(rules.some(r => r.startsWith('numeric-name-string-type') && r.includes("'page'"))).toBe(false);
    expect(rules.some(r => r.startsWith('numeric-name-string-type') && r.includes("'limit'"))).toBe(true);
    expect(rules.some(r => r.startsWith('missing-description') && r.includes("'limit'"))).toBe(true);
    expect(rules.some(r => r.startsWith('unit-mismatch') && r.includes('amount_cents'))).toBe(true);
    expect(rules.some(r => r.startsWith('unit-mismatch') && r.includes('timeout_ms'))).toBe(false);
    expect(rules.some(r => r.startsWith('no-required-list') && r.includes('requestBody'))).toBe(true);
    // The well-formed MCP tool schema has no issues.
    expect(res.issues.filter(i => i.file === 'public/mcp.json')).toEqual([]);
    for (const i of res.issues) {
      expect(i.file).toBeTruthy();
      expect(i.location).toBeTruthy();
    }
  });

  it('splits names into word tokens', () => {
    expect(nameTokens('amountCents')).toEqual(['amount', 'cents']);
    expect(nameTokens('timeout_ms')).toEqual(['timeout', 'ms']);
    expect(nameTokens('items')).toEqual(['items']);
  });
});

describe('doc size', () => {
  it('measures files on disk and labels tokens as an estimate', () => {
    const root = join(dir, 'docs-site');
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs', 'a.md'), '# A\n\n' + 'x'.repeat(395));
    const res = measureDocSize(root);
    expect(res.filesFound).toBe(1);
    expect(res.files[0].bytes).toBe(400);
    expect(res.files[0].estimatedTokens).toBe(100);
    expect(res.tokenEstimateMethod).toMatch(/no tokenizer/);
    expect(res.pricing).toBeUndefined();
  });

  it('reports zero, not a synthesized sample, when no docs exist', () => {
    const empty = mkdtempSync(join(tmpdir(), 'glintbase-nodocs-'));
    try {
      const res = measureDocSize(empty);
      expect(res.filesFound).toBe(0);
      expect(res.totalEstimatedTokens).toBe(0);
      expect(res.note).toMatch(/Nothing was measured/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('canary check', () => {
  it('directory mode reports no status code because no request is made', async () => {
    const root = join(dir, 'next-app');
    mkdirSync(join(root, 'app'), { recursive: true });
    writeFileSync(join(root, 'app', 'not-found.tsx'), 'export default function NotFound() { return null }');
    const res = await auditCanaryRoutes(root);
    expect(res.method).toBe('file-check');
    expect(res.canaryStatusCode).toBeNull();
    expect(res.spaLeakDetected).toBeNull();
    expect(res.riskGrade).toBe('HANDLER_FOUND');
  });

  it('does not count a stray "404" string in a server file as a handler', async () => {
    const root = join(dir, 'express-app');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'server.js'), "const port = 4040; // see issue 404\n");
    const res = await auditCanaryRoutes(root);
    expect(res.riskGrade).toBe('NO_HANDLER_FOUND');
  });

  it('URL mode reports UNREACHABLE, not SECURE, when there is no response', async () => {
    const res = await auditCanaryRoutes('http://127.0.0.1:1');
    expect(res.method).toBe('http-probe');
    expect(res.canaryStatusCode).toBeNull();
    expect(res.riskGrade).toBe('UNREACHABLE');
  });
});

describe('auth handbook check', () => {
  it('reports mentions, never fabricated header names or VERIFIED', async () => {
    const root = join(dir, 'auth-site');
    mkdirSync(join(root, 'public'), { recursive: true });
    writeFileSync(join(root, 'public', 'auth.md'), '---\ntitle: Auth\n---\nUse `Authorization: Bearer <key>`. We apply a rate limit. Revoke keys at /revoke.\n');
    const res = await verifyAgentAuth(root);
    expect(res.handbookStatus).toBe('STRUCTURED');
    expect(res.authSchemesMentioned).toContain('bearer_token');
    expect(res.endpointsMentioned).toContain('revocation');
    expect(res.rateLimitMentioned).toBe(true);
    expect((res as any).rateLimitHeaders).toBeUndefined();
    expect(res.discoveryDocument.found).toBe(false);
  });
});
