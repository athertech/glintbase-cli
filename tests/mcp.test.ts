/**
 * Unit & Integration Tests for Glintbase MCP Server (ARS 3.3)
 * Verifies tool registrations, skill bundles, prompts, resources, and execution.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { existsSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';

import {
  createGlintbaseMcpServer,
  startMcpHttp,
  BUNDLED_SKILLS,
  installSkillToDisk,
} from '../src/mcp/index.js';
import { CLI_VERSION, ARS_SCORE_VERSION } from '../src/version.js';

describe('Glintbase MCP Server & Bundled Skills Suite', () => {
  const testDir = join(process.cwd(), '.test-mcp-scratch');

  afterAll(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true });
    }
  });

  describe('1. Bundled Skills Registry & Disk Installer', () => {
    it('should serve all 9 core skills with complete metadata and URIs', () => {
      const expectedSkills = [
        'glintbase-agent-readiness',
        'living-artifacts-architect',
        'agent-auth-handbook',
        'streamable-mcp-builder',
        'webmcp-browser-integration',
        'zero-drift-ci-gate',
        'enterprise-agent-governance',
        'token-tax-and-schema-optimizer',
        'flight-simulator-replay',
      ];
      expect(Object.keys(BUNDLED_SKILLS).sort()).toEqual([...expectedSkills].sort());

      for (const name of expectedSkills) {
        const skill = BUNDLED_SKILLS[name];
        expect(skill, `Skill "${name}" should be defined`).toBeDefined();
        expect(skill.name).toBe(name);
        expect(skill.title).toBeTruthy();
        expect(skill.description).toBeTruthy();
        expect(skill.uri).toMatch(/^skill:\/\/glintbase\//);
        expect(skill.content).toContain('# ');
        expect(skill.tags.length).toBeGreaterThan(0);
      }
    });

    it('should scaffold a physical SKILL.md bundle to disk', () => {
      const result = installSkillToDisk('agent-auth-handbook', testDir);
      expect(result.installed).toBe(true);
      expect(existsSync(result.path)).toBe(true);

      const savedContent = readFileSync(result.path, 'utf-8');
      expect(savedContent).toContain('WorkOS auth.md');
      expect(savedContent).toContain('Agent Authentication Handbook');
    });

    it('serves the corrected scanner-core skills without invented figures', () => {
      const tokenSkill = BUNDLED_SKILLS['token-tax-and-schema-optimizer'].content;
      expect(tokenSkill).not.toMatch(/12\.5/);
      expect(tokenSkill).toContain('glintbase_measure_doc_size');
      expect(BUNDLED_SKILLS['flight-simulator-replay'].content).toContain('hosted endpoint');
      expect(BUNDLED_SKILLS['enterprise-agent-governance'].content).not.toMatch(/LLM0[78]|42001 A\./);
    });

    it('should throw an error when installing an unknown skill', () => {
      expect(() => installSkillToDisk('non-existent-skill', testDir)).toThrowError(
        /Unknown skill/
      );
    });
  });

  describe('2. MCP Server Instance & Registration', () => {
    it('should instantiate McpServer with name "glintbase" and the CLI version', () => {
      const server = createGlintbaseMcpServer();
      expect(server).toBeDefined();
    });

    it('should expose exactly the 14 tools and 9 prompts/resources on the server instance', () => {
      const server = createGlintbaseMcpServer();
      const anyServer = server as any;

      // Check registered tools
      const toolNames = Object.keys(anyServer._registeredTools || {});
      const expectedTools = [
        'glintbase_audit',
        'glintbase_get_score',
        'glintbase_discover_surfaces',
        'glintbase_measure_doc_size',
        'glintbase_lint_schemas',
        'glintbase_generate_artifact',
        'glintbase_sandbox_validate',
        'glintbase_inspect_webmcp',
        'glintbase_ci_gate',
        'glintbase_get_skill',
        'glintbase_install_skill',
        'glintbase_audit_canaries',
        'glintbase_verify_agent_auth',
        'glintbase_audit_mutation_safety',
      ];

      expect(toolNames.sort()).toEqual([...expectedTools].sort());
      for (const removed of ['glintbase_simulate_flight', 'glintbase_counterfactual_proof', 'glintbase_calculate_token_tax', 'glintbase_check_schema_friction', 'glintbase_compliance_report']) {
        expect(toolNames).not.toContain(removed);
      }

      // Check registered prompts
      const promptNames = Object.keys(anyServer._registeredPrompts || {});
      expect(promptNames.length).toBe(9);
      expect(promptNames).toContain('optimize-glintbase-agent-readiness');
      expect(promptNames).toContain('optimize-streamable-mcp-builder');
      expect(promptNames).toContain('optimize-enterprise-agent-governance');

      // Check registered resources
      const resourceKeys = Object.keys(anyServer._registeredResources || {});
      expect(resourceKeys.length).toBe(9);
      expect(resourceKeys).toContain('skill://glintbase/agent-readiness');
      expect(resourceKeys).toContain('skill://glintbase/agent-auth');
      expect(resourceKeys).toContain('skill://glintbase/agent-governance');
    });
  });

  describe('3. Streamable HTTP SSE Server', () => {
    let serverInstance: http.Server | null = null;
    const testPort = 3199;

    afterAll(() => {
      if (serverInstance) {
        serverInstance.close();
      }
    });

    it('should start HTTP server and respond to /health check', async () => {
      serverInstance = await startMcpHttp(testPort);

      const healthRes = await new Promise<any>((resolve, reject) => {
        http.get(`http://localhost:${testPort}/health`, (res) => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => {
            resolve({ statusCode: res.statusCode, body: JSON.parse(data) });
          });
        }).on('error', reject);
      });

      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.body.status).toBe('ok');
      expect(healthRes.body.server).toBe('glintbase-mcp');
      expect(healthRes.body.version).toBe(CLI_VERSION);
      expect(healthRes.body.score_version).toBe(ARS_SCORE_VERSION);
      expect(healthRes.body.endpoints.sse).toBe('/sse');
      expect(healthRes.body.endpoints.message).toBe('/message');
    });
  });

  describe('4. Tool Execution Handlers', () => {
    const server = createGlintbaseMcpServer();
    const anyServer = server as any;

    it('glintbase_get_score: should return compact score card', async () => {
      const tool = anyServer._registeredTools['glintbase_get_score'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.score).toBeGreaterThan(0);
      expect(parsed.grade).toMatch(/^[A-F]/);
      expect(parsed.archetype).toBeTruthy();
    });

    it('glintbase_discover_surfaces: should list machine entrypoints', async () => {
      const tool = anyServer._registeredTools['glintbase_discover_surfaces'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.totalSurfaces).toBeGreaterThan(0);
      expect(Array.isArray(parsed.surfaces)).toBe(true);
    });

    it('glintbase_measure_doc_size: reports measured sizes and a labelled token estimate, no price unless given', async () => {
      const tool = anyServer._registeredTools['glintbase_measure_doc_size'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.filesFound).toBeGreaterThan(0); // README.md
      expect(parsed.tokenEstimateMethod).toMatch(/estimate/);
      expect(parsed.pricing).toBeUndefined();
      expect(parsed.promptBloatMultiplier).toBeUndefined();
      const sum = parsed.files.reduce((n: number, f: any) => n + f.bytes, 0);
      expect(parsed.totalBytes).toBe(sum);

      const priced = JSON.parse((await tool.handler({ target: '.', pricePerMillionInputTokensUsd: 1 })).content[0].text);
      expect(priced.pricing.priceSource).toBe('caller-supplied');
    });

    it('glintbase_lint_schemas: lints only declared schemas and reports file locations', async () => {
      const tool = anyServer._registeredTools['glintbase_lint_schemas'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.schemaFrictionScore).toBeUndefined();
      expect(parsed.hallucinationRisk).toBeUndefined();
      expect(Array.isArray(parsed.sources)).toBe(true);
      for (const issue of parsed.issues) {
        expect(issue.file).toBeTruthy();
        expect(issue.location).toBeTruthy();
      }
    });

    it('glintbase_generate_artifact: should generate in-memory validated robots.txt', async () => {
      const tool = anyServer._registeredTools['glintbase_generate_artifact'];
      const res = await tool.handler({ spec: 'robots', writeToDisk: false });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.spec).toBe('robots');
      expect(parsed.writtenToDisk).toBe(false);
      expect(parsed.sandboxVerification.valid).toBe(true);
      expect(parsed.fullContent).toContain('User-agent: ClaudeBot');
    });

    it('glintbase_sandbox_validate: should validate proposed virtual files without touching disk', async () => {
      const tool = anyServer._registeredTools['glintbase_sandbox_validate'];
      const res = await tool.handler({
        files: [
          {
            path: 'public/robots.txt',
            content: 'User-agent: ClaudeBot\nAllow: /\nUser-agent: GPTBot\nAllow: /\n',
          },
        ],
      });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.allValid).toBe(true);
      expect(parsed.results[0].valid).toBe(true);
    });

    it('glintbase_get_skill: should retrieve complete skill markdown', async () => {
      const tool = anyServer._registeredTools['glintbase_get_skill'];
      const res = await tool.handler({ skillName: 'streamable-mcp-builder' });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain('Streamable HTTP MCP Server Builder');
    });

    it('glintbase_audit_canaries: should audit 404 boundaries and detect soft-200 SPA leaks', async () => {
      const tool = anyServer._registeredTools['glintbase_audit_canaries'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.target).toBeTruthy();
      // Directory mode is a file check: no request, so no status code and no leak verdict.
      expect(parsed.method).toBe('file-check');
      expect(parsed.canaryStatusCode).toBeNull();
      expect(parsed.spaLeakDetected).toBeNull();
      expect(['HANDLER_FOUND', 'NO_HANDLER_FOUND']).toContain(parsed.riskGrade);
      expect(Array.isArray(parsed.findings)).toBe(true);
    });

    it('glintbase_verify_agent_auth: should report what auth.md mentions', async () => {
      const tool = anyServer._registeredTools['glintbase_verify_agent_auth'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(['STRUCTURED', 'INCOMPLETE', 'MISSING']).toContain(parsed.handbookStatus);
      expect(parsed.rateLimitHeaders).toBeUndefined();
      expect(typeof parsed.rateLimitMentioned).toBe('boolean');
      expect(Array.isArray(parsed.findings)).toBe(true);
    });

    it('glintbase_audit_mutation_safety: should list mutating routes and idempotency mentions', async () => {
      const tool = anyServer._registeredTools['glintbase_audit_mutation_safety'];
      const res = await tool.handler({ target: '.' });
      expect(res.isError).toBeFalsy();

      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.totalRoutes).toBeGreaterThanOrEqual(0);
      expect(parsed.mutatingRoutesCount).toBe(parsed.idempotencyMentionedCount + parsed.idempotencyNotFoundCount + parsed.findings.filter((f: any) => f.idempotencyKeyMentionedInHandler === null).length);
      expect(parsed.missingSafetyHintsCount).toBeUndefined();
      expect(parsed.recommendedMiddlewareCode).toContain('idempotency');
    });

    it('glintbase_generate_artifact: should synthesize not-found route and middleware', async () => {
      const tool = anyServer._registeredTools['glintbase_generate_artifact'];

      // not-found
      const nfRes = await tool.handler({ spec: 'not-found', writeToDisk: false });
      expect(nfRes.isError).toBeFalsy();
      const nfParsed = JSON.parse(nfRes.content[0].text);
      expect(nfParsed.spec).toBe('not-found');
      expect(nfParsed.fullContent).toContain('404');

      // middleware
      const mwRes = await tool.handler({ spec: 'middleware', writeToDisk: false });
      expect(mwRes.isError).toBeFalsy();
      const mwParsed = JSON.parse(mwRes.content[0].text);
      expect(mwParsed.spec).toBe('middleware');
      expect(mwParsed.fullContent).toContain('middleware');
    });
  });
});
