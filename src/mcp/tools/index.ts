/**
 * Glintbase MCP Tool Suite (ARS 3.4 engine via @glintbase/scanner-core)
 *
 * 14 MCP tools. Every number they return is either measured (a real HTTP request or a
 * real file read) or labelled as an estimate with its method. Nothing is simulated.
 *
 * 1.  glintbase_audit                 Full ARS 3.4 audit (AST + live probes, dynamic denominator)
 * 2.  glintbase_get_score             Compact score card
 * 3.  glintbase_discover_surfaces     Which agent entrypoint files exist in a codebase
 * 4.  glintbase_measure_doc_size      Per-file size of markdown docs (bytes, chars, estimated tokens)
 * 5.  glintbase_lint_schemas          Static lint of declared OpenAPI / MCP tool schemas
 * 6.  glintbase_generate_artifact     Generate an agent artifact, with structural pre-flight checks
 * 7.  glintbase_sandbox_validate      Structural pre-flight checks on proposed artifact files
 * 8.  glintbase_inspect_webmcp        Text check of a WebMCP provider component
 * 9.  glintbase_ci_gate               CI score threshold + git drift check with PR markdown
 * 10. glintbase_get_skill             Retrieve a bundled markdown skill
 * 11. glintbase_install_skill         Write a bundled skill to .agents/skills/<name>/SKILL.md
 * 12. glintbase_audit_canaries        Soft-404 check: real request for a URL, 404-handler file check for a directory
 * 13. glintbase_verify_agent_auth     What auth.md documents, plus a real request for the RFC 9728 discovery doc
 * 14. glintbase_audit_mutation_safety Mutating routes and whether their handlers mention an idempotency key
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { runCodebaseArs3Audit } from '../../core/codebaseAudit.js';
import { runArs3Probes, validateScanUrl, type Ars3Scorecard } from '@glintbase/scanner-core';
import { ARS_LABEL, CHECK_COUNT } from '../../version.js';
import { resolveAuditTarget } from '../../core/urlPolicy.js';
import { inspectWorkspaceGaps } from '../../session/agentBrain.js';
import { scanRoutes } from '../../ast/routeScanner.js';
import {
  generateRobotsTxt,
  generateAuthMd,
  generateArdJson,
  generateMcpRoute,
  generateNotFoundRoute,
  generateMiddleware,
} from '../../ast/generators.js';
import { getWebMcpComponentTemplate } from '../../ast/injector.js';
import { generateLlmsTxt, generateLlmsFullTxt, indexDocumentation } from '../../ast/docIndexer.js';
import { ArsSandbox } from '../../core/sandbox.js';
import { measureDocSize } from '../../core/docSize.js';
import { lintProjectSchemas } from '../../core/schemaLint.js';
import { inspectGitDrift, formatGitHubStepSummary } from '../../commands/ci.js';
import { BUNDLED_SKILLS, installSkillToDisk } from '../skills/index.js';
import { auditCanaryRoutes } from '../../core/security/canaryAuditor.js';
import { verifyAgentAuth } from '../../core/security/authVerifier.js';
import { auditMutationSafety } from '../../core/security/mutationAuditor.js';

/**
 * Runs the ARS engine on a URL (after the engine's URL policy) or the codebase auditor
 * on a directory. Private / loopback URLs are refused by the shared policy.
 */
async function auditTarget(isUrl: boolean, target: string): Promise<Ars3Scorecard> {
  if (!isUrl) return runCodebaseArs3Audit(target);
  const policy = validateScanUrl(target, { allowHttp: true });
  if (!policy.ok || !policy.url) {
    throw new Error(
      `Cannot audit ${target}: ${policy.message || 'URL rejected by the scan URL policy'} (${policy.code}). ` +
        'Live probes only run against public hosts; pass a project directory to audit a local codebase.'
    );
  }
  return runArs3Probes(policy.url);
}

export function registerAllTools(server: McpServer): void {
  // ── 1. glintbase_audit ──────────────────────────────────────────────────────────
  server.tool(
    'glintbase_audit',
    `Execute a comprehensive ${ARS_LABEL} agent-readiness audit (same engine as scan.glintbase.dev) across 4 layers (Discovery, Access, Usability, Payments). Accepts a local directory or public URL. Returns letter grade (A+ to F), total score (0-100), score_version, evidence coverage, dynamic denominator breakdown, and top blockers with actionable remediation recipes. Set verbose=true for all individual check results (${CHECK_COUNT} registered checks).`,
    {
      target: z.string().optional().describe('Target codebase directory (e.g. ".") or URL (e.g. "https://docs.example.com")'),
      failUnder: z.number().optional().describe('Optional threshold (0-100) to check against'),
      verbose: z.boolean().optional().describe(`Include exhaustive list of all check results (${CHECK_COUNT} registered; default: false)`),
    },
    async ({ target = '.', failUnder, verbose = false }) => {
      try {
        const targetInfo = resolveAuditTarget(target);
        const effectiveTarget = targetInfo.isUrl ? (targetInfo.normalizedUrl || targetInfo.target) : targetInfo.target;
        const scorecard = await auditTarget(targetInfo.isUrl, effectiveTarget);

        const blockers = (scorecard.results || [])
          .filter(c => c.status === 'fail' || c.status === 'warn')
          .slice(0, 5)
          .map(c => ({
            checkId: c.checkId,
            name: c.name || c.checkId,
            status: c.status,
            earnedPoints: c.earnedPoints,
            maxPoints: c.maxPoints,
            message: c.message,
            fixHint: c.remediation?.fixCommand || null,
          }));

        const passesGate = failUnder !== undefined ? scorecard.score >= failUnder : undefined;

        const layerSummaries = Object.values(scorecard.layers).map(l => ({
          layer: l.layer,
          name: l.name,
          score: `${l.totalEarned}/${l.baseMax}`,
          status: l.statusText,
        }));

        const summary = {
          target: effectiveTarget,
          archetype: scorecard.archetype.label,
          grade: scorecard.grade,
          score: scorecard.score,
          score_version: scorecard.version,
          evidence: scorecard.evidence,
          baseDenominator: scorecard.baseDenominator,
          activeDenominator: scorecard.activeDenominator,
          totalEarned: scorecard.totalEarned,
          passesGate,
          layers: layerSummaries,
          topBlockers: blockers,
          ...(verbose ? { allChecks: scorecard.results } : {}),
        };

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(summary, null, 2),
            },
          ],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 2. glintbase_get_score ──────────────────────────────────────────────────────
  server.tool(
    'glintbase_get_score',
    `Fetch an ultra-compact ${ARS_LABEL} score card (<200 tokens). Ideal for quick checks and CI status monitoring without burning agent context window.`,
    {
      target: z.string().optional().describe('Target codebase directory or URL (default: ".")'),
      failUnder: z.number().optional().describe('Optional quality gate threshold (e.g. 75)'),
    },
    async ({ target = '.', failUnder = 75 }) => {
      try {
        const targetInfo = resolveAuditTarget(target);
        const effectiveTarget = targetInfo.isUrl ? (targetInfo.normalizedUrl || targetInfo.target) : targetInfo.target;
        const scorecard = await auditTarget(targetInfo.isUrl, effectiveTarget);

        const result = {
          target: effectiveTarget,
          score: scorecard.score,
          score_version: scorecard.version,
          grade: scorecard.grade,
          archetype: scorecard.archetype.label,
          passesGate: scorecard.score >= failUnder,
          layers: Object.fromEntries(
            Object.values(scorecard.layers).map(l => [l.layer, `${l.totalEarned}/${l.baseMax}`])
          ),
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 3. glintbase_discover_surfaces ──────────────────────────────────────────────
  server.tool(
    'glintbase_discover_surfaces',
    `Discover all machine-readable entrypoints in a codebase or API ecosystem: robots.txt, llms.txt, llms-full.txt, .well-known/ard.json, auth.md, mcp.json, streamable /api/mcp route, WebMCP provider, and OpenAPI specs.`,
    {
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const targetDir = resolve(process.cwd(), target);
        const gaps = inspectWorkspaceGaps(targetDir);
        const routes = scanRoutes(targetDir, gaps.profile);

        const hasMcpRoute = gaps.hasMcp
          || existsSync(join(targetDir, 'app', 'api', 'mcp', 'route.ts'))
          || existsSync(join(targetDir, 'src', 'app', 'api', 'mcp', 'route.ts'))
          || existsSync(join(targetDir, 'routes', 'mcp.ts'));

        const hasWebMcp = existsSync(join(targetDir, 'src', 'components', 'WebMcpProvider.tsx'))
          || existsSync(join(targetDir, 'components', 'WebMcpProvider.tsx'));

        const hasOpenApi = existsSync(join(targetDir, 'openapi.json'))
          || existsSync(join(targetDir, 'public', 'openapi.json'));

        const surfaces = [
          { type: 'robots_txt', found: gaps.hasRobots, path: 'public/robots.txt' },
          { type: 'llms_txt', found: gaps.hasLlms, path: 'public/llms.txt' },
          { type: 'auth_md', found: gaps.hasAuth, path: 'public/auth.md' },
          { type: 'ard_json', found: gaps.hasArd, path: '.well-known/ard.json' },
          { type: 'mcp_route', found: hasMcpRoute, path: 'app/api/mcp/route.ts' },
          { type: 'webmcp', found: hasWebMcp, path: 'components/WebMcpProvider.tsx' },
          { type: 'openapi', found: hasOpenApi, path: 'openapi.json' },
        ];

        const result = {
          target: targetDir,
          framework: gaps.profile.name,
          routesDiscovered: routes.length,
          documentationFiles: gaps.docsCount,
          totalSurfaces: surfaces.length,
          foundCount: surfaces.filter(s => s.found).length,
          missingCount: surfaces.filter(s => !s.found).length,
          surfaces,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 4. glintbase_measure_doc_size ──────────────────────────────────────────────
  server.tool(
    'glintbase_measure_doc_size',
    `Measure the project's markdown documentation file by file: bytes and characters read from disk, plus an estimated token count (characters / 4, labelled as an estimate; no tokenizer is run). Pass pricePerMillionInputTokensUsd to also get the input cost of reading every doc once at that price; no price is assumed otherwise.`,
    {
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
      pricePerMillionInputTokensUsd: z.number().nonnegative().optional().describe('Optional model input price in USD per 1M tokens, supplied by the caller'),
    },
    async ({ target = '.', pricePerMillionInputTokensUsd }) => {
      try {
        const result = measureDocSize(resolve(process.cwd(), target), pricePerMillionInputTokensUsd);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 5. glintbase_lint_schemas ──────────────────────────────────────────────────
  server.tool(
    'glintbase_lint_schemas',
    `Statically lint the schemas a project declares: openapi.json / swagger.json operations and MCP tool inputSchemas in a manifest with a tools[] array (searched in ., public/, .well-known/, docs/, static/). Reports each issue with its file and JSON location: missing descriptions, missing types, no required list, unit mismatches between a property name and its description, and number-like names typed as string. Returns no issues, with a note, when no schema file is found. Does not run an agent or measure model behaviour.`,
    {
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const result = lintProjectSchemas(target);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 6. glintbase_generate_artifact ─────────────────────────────────────────────
  server.tool(
    'glintbase_generate_artifact',
    `Generate an agent artifact (robots, llms, llms-full, auth, mcp, webmcp, ard, not-found, middleware) and run structural pre-flight checks on it in memory (parse, required keys, required substrings) before returning. Set writeToDisk=true to automatically write to standard project paths (e.g. public/llms.txt, app/api/mcp/route.ts, app/not-found.tsx).`,
    {
      spec: z.enum(['robots', 'llms', 'llms-full', 'auth', 'mcp', 'webmcp', 'ard', 'not-found', 'middleware']).describe('Artifact to generate'),
      framework: z.enum(['next-app-router', 'next-pages', 'express', 'vite', 'generic']).optional().describe('Target framework (auto-detected if omitted)'),
      writeToDisk: z.boolean().optional().describe('If true, writes the generated artifact to disk (default: false)'),
      targetDir: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ spec, framework, writeToDisk = false, targetDir = '.' }) => {
      try {
        const root = resolve(process.cwd(), targetDir);
        const gaps = inspectWorkspaceGaps(root);
        const activeFramework = framework || gaps.profile.name;
        const routes = scanRoutes(root, gaps.profile);
        const docs = indexDocumentation(root);

        let content = '';
        let targetPath = '';

        switch (spec) {
          case 'robots':
            content = generateRobotsTxt();
            targetPath = join(gaps.profile.publicDir, 'robots.txt');
            break;
          case 'llms':
            content = generateLlmsTxt(docs);
            targetPath = join(gaps.profile.publicDir, 'llms.txt');
            break;
          case 'llms-full':
            content = generateLlmsFullTxt(docs);
            targetPath = join(gaps.profile.publicDir, 'llms-full.txt');
            break;
          case 'auth':
            content = generateAuthMd({ projectName: gaps.profile.name, routes });
            targetPath = join(gaps.profile.publicDir, 'auth.md');
            break;
          case 'mcp':
            content = generateMcpRoute(routes, activeFramework as any);
            targetPath = activeFramework.startsWith('next') ? 'app/api/mcp/route.ts' : 'routes/mcp.ts';
            break;
          case 'webmcp':
            content = getWebMcpComponentTemplate(true);
            targetPath = 'components/WebMcpProvider.tsx';
            break;
          case 'ard':
            content = generateArdJson({ name: gaps.profile.name, hasMcp: gaps.hasMcp, hasAuth: gaps.hasAuth });
            targetPath = '.well-known/ard.json';
            break;
          case 'not-found':
            content = generateNotFoundRoute(activeFramework as any);
            targetPath = activeFramework.startsWith('next') ? 'app/not-found.tsx' : 'routes/not-found.ts';
            break;
          case 'middleware':
            content = generateMiddleware();
            targetPath = 'middleware.ts';
            break;
        }

        // Validate in-memory with ArsSandbox
        const sandbox = new ArsSandbox();
        const verification = sandbox.verifyArtifact({
          targetPath,
          content,
          action: 'create',
          rationale: `Synthesized ${spec} artifact`,
          pointsImpact: 10,
          layer: 'usability',
        });

        let written = false;
        let finalPath = join(root, targetPath);

        if (writeToDisk) {
          const dir = dirname(finalPath);
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
          writeFileSync(finalPath, content, 'utf-8');
          written = true;
        }

        const result = {
          spec,
          framework: activeFramework,
          targetPath,
          writtenToDisk: written,
          sandboxVerification: {
            valid: verification.errors.length === 0,
            diagnostics: verification.diagnostics,
            errors: verification.errors,
          },
          contentLength: content.length,
          preview: content.slice(0, 600) + (content.length > 600 ? '\n... [truncated]' : ''),
          fullContent: content,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 7. glintbase_sandbox_validate ──────────────────────────────────────────────
  server.tool(
    'glintbase_sandbox_validate',
    `Run structural pre-flight checks (parse, required keys, required substrings) on one or more proposed artifact files in memory before writing to disk. Diagnostics say what each file contains; this is not full spec validation.`,
    {
      files: z.array(
        z.object({
          path: z.string().describe('Virtual file destination (e.g. "public/llms.txt")'),
          content: z.string().describe('File content to validate'),
        })
      ).describe('Array of proposed files to validate'),
    },
    async ({ files }) => {
      try {
        const sandbox = new ArsSandbox();
        const verifications = files.map(f =>
          sandbox.verifyArtifact({
            targetPath: f.path,
            content: f.content,
            action: 'create',
            rationale: 'In-memory validation',
            pointsImpact: 10,
            layer: 'usability',
          })
        );

        const allValid = verifications.every(v => v.errors.length === 0);
        const result = {
          totalFilesChecked: files.length,
          allValid,
          results: verifications.map((v, i) => ({
            path: files[i].path,
            valid: v.errors.length === 0,
            diagnostics: v.diagnostics,
            errors: v.errors,
          })),
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 8. glintbase_inspect_webmcp ───────────────────────────────────────────────
  server.tool(
    'glintbase_inspect_webmcp',
    `Text check of a WebMCP provider component (components/WebMcpProvider.tsx or app/layout.tsx): whether its source mentions modelContext, registerTool and modelContextReady. Nothing is executed in a browser.`,
    {
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const root = resolve(process.cwd(), target);
        const candidatePaths = [
          join(root, 'src', 'components', 'WebMcpProvider.tsx'),
          join(root, 'components', 'WebMcpProvider.tsx'),
          join(root, 'src', 'app', 'layout.tsx'),
          join(root, 'app', 'layout.tsx'),
        ];

        let foundFile = '';
        let content = '';

        for (const p of candidatePaths) {
          if (existsSync(p)) {
            foundFile = p;
            content = readFileSync(p, 'utf-8');
            break;
          }
        }

        const hasModelContext = content.includes('window.modelContext') || content.includes('modelContext');
        const hasRegisterTool = content.includes('registerTool');
        const hasModelContextReady = content.includes('modelContextReady');

        const result = {
          target: root,
          providerFound: Boolean(foundFile),
          filePath: foundFile || null,
          checks: {
            hasModelContextRegistration: hasModelContext,
            hasDynamicRegisterToolApi: hasRegisterTool,
            dispatchesModelContextReadyEvent: hasModelContextReady,
          },
          status: (hasModelContext && hasRegisterTool) ? 'COMPLIANT' : 'MISSING_OR_INCOMPLETE',
          remediationHint: !foundFile
            ? 'Run glintbase_generate_artifact with spec="webmcp" to synthesize WebMcpProvider.tsx.'
            : null,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 9. glintbase_ci_gate ──────────────────────────────────────────────────────
  server.tool(
    'glintbase_ci_gate',
    `Run the Glintbase Enterprise CI quality gate. Evaluates --fail-under score threshold, checks for git drift against base branch, and returns a formatted GitHub PR markdown comment with pass/fail verdict.`,
    {
      threshold: z.number().optional().default(75).describe('Minimum ARS score required to pass (default: 75)'),
      baseRef: z.string().optional().default('origin/main').describe('Base git branch to evaluate drift against'),
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ threshold = 75, baseRef = 'origin/main', target = '.' }) => {
      try {
        const root = resolve(process.cwd(), target);
        const scorecard = await runCodebaseArs3Audit(root);
        const drift = inspectGitDrift(baseRef, root);
        const passed = scorecard.score >= threshold && !drift.driftDetected;

        const prComment = formatGitHubStepSummary(
          scorecard,
          threshold,
          passed,
          root,
          drift.reasons,
          []
        );

        const result = {
          passed,
          score: scorecard.score,
          threshold,
          grade: scorecard.grade,
          archetype: scorecard.archetype.label,
          driftDetected: drift.driftDetected,
          driftReasons: drift.reasons,
          prCommentMarkdown: prComment,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 10. glintbase_get_skill ────────────────────────────────────────────────────
  server.tool(
    'glintbase_get_skill',
    `Fetch the full markdown of a bundled Glintbase skill. Available: ${Object.keys(BUNDLED_SKILLS).join(', ')}.`,
    {
      skillName: z.string().describe('Skill identifier (e.g. "glintbase-agent-readiness" or "agent-auth-handbook")'),
    },
    async ({ skillName }) => {
      const skill = BUNDLED_SKILLS[skillName];
      if (!skill) {
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                error: `Unknown skill: "${skillName}". Available skills: ${Object.keys(BUNDLED_SKILLS).join(', ')}`,
              }),
            },
          ],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: skill.content,
          },
        ],
      };
    }
  );

  // ── 11. glintbase_install_skill ────────────────────────────────────────────────
  server.tool(
    'glintbase_install_skill',
    `Scaffold a physical SKILL.md bundle directly into your repository (defaults to .agents/skills/<skill-name>/SKILL.md). Makes the skill immediately discoverable by Cursor, Claude Code, Windsurf, or Antigravity agents.`,
    {
      skillName: z.string().describe('Name of the skill to install'),
      targetDir: z.string().optional().default('.agents/skills').describe('Base directory to install the skill into (default: .agents/skills)'),
    },
    async ({ skillName, targetDir = '.agents/skills' }) => {
      try {
        const installResult = installSkillToDisk(skillName, targetDir);
        const result = {
          installed: true,
          skillName,
          title: installResult.skill.title,
          filePath: installResult.path,
          message: `Installed "${installResult.skill.title}" to ${installResult.path}. Your coding agent can now load this skill automatically!`,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 12. glintbase_audit_canaries ───────────────────────────────────────────────
  server.tool(
    'glintbase_audit_canaries',
    `Soft-404 check. For a URL: requests one random nonexistent path and reports the real HTTP status (200 with an HTML page = soft-404; no response = UNREACHABLE). For a directory: reports whether a 404 handler file exists (app/not-found.tsx, pages/404.tsx, or a 404 response in a server file); no request is made and no status code is reported.`,
    {
      target: z.string().optional().describe('Target codebase directory or URL (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const result = await auditCanaryRoutes(target);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 13. glintbase_verify_agent_auth ────────────────────────────────────────────
  server.tool(
    'glintbase_verify_agent_auth',
    `Report what a project's auth.md documents: frontmatter, auth schemes and endpoint kinds it mentions (keyword matches, not requested). For a URL, auth.md and the RFC 9728 /.well-known/oauth-protected-resource document are fetched with real GETs and their HTTP statuses reported. No token, revocation or rate-limited endpoint is called.`,
    {
      target: z.string().optional().describe('Target codebase directory or URL (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const result = await verifyAgentAuth(target);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );

  // ── 14. glintbase_audit_mutation_safety ────────────────────────────────────────
  server.tool(
    'glintbase_audit_mutation_safety',
    `List state-changing routes (POST/PUT/PATCH/DELETE) found in the codebase and whether each handler's source file mentions an idempotency key (a text match, not proof of enforcement). Flags payment-like paths with no mention for review first. No route is called.`,
    {
      target: z.string().optional().describe('Target codebase directory (default: ".")'),
    },
    async ({ target = '.' }) => {
      try {
        const result = auditMutationSafety(target);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message }) }],
          isError: true,
        };
      }
    }
  );
}
