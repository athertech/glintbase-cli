/**
 * In-Memory ARS 3.4 Verification Sandbox.
 * Specification: GLINTBASE_AUDIT_3_0_UPGRADE_SPEC.md (Section 5)
 *
 * Holds proposed artifacts in an in-memory virtual filesystem and runs static
 * pre-flight checks on their text before anything touches disk. The checks are
 * structural (parse, required keys, required substrings); diagnostics say what was
 * found, not that a spec was fully validated.
 */

import type { ProposedArtifact, SandboxVerificationResult } from '../harness/types.js';

export class ArsSandbox {
  private vfs: Map<string, string> = new Map();

  constructor(initialFiles?: Record<string, string>) {
    if (initialFiles) {
      for (const [path, content] of Object.entries(initialFiles)) {
        this.vfs.set(this.normalizePath(path), content);
      }
    }
  }

  /**
   * Mount a proposed artifact into the virtual filesystem.
   */
  public mount(artifact: ProposedArtifact): void {
    this.vfs.set(this.normalizePath(artifact.targetPath), artifact.content);
  }

  /**
   * Mount multiple proposed artifacts.
   */
  public mountAll(artifacts: ProposedArtifact[]): void {
    for (const a of artifacts) {
      this.mount(a);
    }
  }

  /**
   * Get virtual file content.
   */
  public getFile(path: string): string | undefined {
    return this.vfs.get(this.normalizePath(path));
  }

  /**
   * Validate a single proposed artifact against ARS specifications.
   */
  public verifyArtifact(artifact: ProposedArtifact): SandboxVerificationResult {
    const diagnostics: string[] = [];
    const errors: string[] = [];
    const normalized = this.normalizePath(artifact.targetPath);
    const content = artifact.content;

    // 1. Validate robots.txt
    if (normalized.endsWith('robots.txt')) {
      const lower = content.toLowerCase();
      const hasClaude = lower.includes('claudebot');
      const hasGpt = lower.includes('gptbot');
      const hasContentSignals = lower.includes('content-signals') || lower.includes('search=yes');

      if (!hasClaude && !hasGpt) {
        errors.push('robots.txt must explicitly permit ClaudeBot and GPTBot');
      } else {
        diagnostics.push('robots.txt names ClaudeBot or GPTBot');
      }

      if (hasContentSignals) {
        diagnostics.push('robots.txt contains a Content-Signals line');
      } else {
        diagnostics.push('robots.txt has no Content-Signals line');
      }
    }

    // 2. Validate auth.md
    if (normalized.endsWith('auth.md')) {
      const hasFrontmatter = content.startsWith('---') && content.indexOf('---', 3) > 3;
      const lower = content.toLowerCase();
      const hasBearer = lower.includes('bearer') || lower.includes('api_key') || lower.includes('token');

      if (!hasFrontmatter) {
        errors.push('auth.md must start with YAML frontmatter between `---` markers');
      }
      if (!hasBearer) {
        errors.push('auth.md body must document API Key or Bearer authorization header');
      }

      if (errors.length === 0) {
        diagnostics.push('auth.md has YAML frontmatter and mentions a Bearer, API key or token scheme');
      }
    }

    // 3. Validate llms.txt
    if (normalized.endsWith('llms.txt')) {
      const lines = content.split('\n');
      const hasTitle = lines.some((l) => l.startsWith('# '));
      const hasSummary = content.includes('> ') || content.includes('# ');
      const hasLinks = content.includes('http') || content.includes('[');

      if (!hasTitle) {
        errors.push('llms.txt must have an H1 project title (`# ProjectName`)');
      }
      if (!hasLinks) {
        errors.push('llms.txt must declare markdown links to core resources');
      }

      if (errors.length === 0) {
        diagnostics.push('llms.txt has an H1 title and at least one link');
      }
    }

    // 4. Validate mcp.json
    if (normalized.endsWith('mcp.json')) {
      try {
        const parsed = JSON.parse(content);
        if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Object.keys(parsed.mcpServers).length === 0) {
          errors.push('mcp.json must define a non-empty `mcpServers` object');
        } else {
          diagnostics.push('mcp.json parsed and has a non-empty mcpServers object');
        }
      } catch (err: any) {
        errors.push(`mcp.json syntax error: ${err.message}`);
      }
    }

    // 5. Validate Streamable HTTP MCP Route
    if (normalized.includes('/api/mcp') || normalized.endsWith('mcp/route.ts') || normalized.endsWith('routes/mcp.ts')) {
      const hasExport = content.includes('export async function GET') || content.includes('export async function POST') || content.includes('router.post');
      const hasToolsList = content.includes('tools/list');
      const hasInitialize = content.includes('initialize');
      const hasCors = content.includes('Access-Control-Allow-Origin') || content.includes('OPTIONS');

      if (!hasExport) {
        errors.push('MCP route handler must export GET and/or POST functions');
      } else {
        diagnostics.push('MCP route exports a GET or POST handler');
      }

      if (!hasToolsList || !hasInitialize) {
        errors.push('MCP server handler must implement initialize and tools/list JSON-RPC methods');
      } else {
        diagnostics.push('MCP route source mentions initialize and tools/list');
      }

      if (hasCors) {
        diagnostics.push('MCP route source mentions CORS (Access-Control-Allow-Origin or OPTIONS)');
      }
    }

    // 6. Validate openapi.json
    if (normalized.endsWith('openapi.json')) {
      try {
        const parsed = JSON.parse(content);
        if (!parsed.openapi || !parsed.openapi.startsWith('3.')) {
          errors.push('openapi.json must specify OpenAPI version 3.x (e.g. "3.1.0")');
        } else if (!parsed.info || !parsed.paths) {
          errors.push('openapi.json must define `info` and `paths` objects');
        } else {
          diagnostics.push(`openapi.json parsed: OpenAPI ${parsed.openapi} with info and paths (not validated against the OpenAPI schema)`);
        }
      } catch (err: any) {
        errors.push(`openapi.json syntax error: ${err.message}`);
      }
    }

    // 7. Validate .well-known/ard.json
    if (normalized.endsWith('ard.json')) {
      try {
        const parsed = JSON.parse(content);
        if (!parsed.version || !parsed.endpoints) {
          errors.push('ard.json must declare `version` and `endpoints`');
        } else {
          diagnostics.push('ard.json parsed and has version and endpoints');
        }
      } catch (err: any) {
        errors.push(`ard.json syntax error: ${err.message}`);
      }
    }

    // 8. Validate .well-known/ai-catalog.json
    if (normalized.endsWith('ai-catalog.json')) {
      try {
        const parsed = JSON.parse(content);
        if (!parsed.$schema || !Array.isArray(parsed.services)) {
          errors.push('ai-catalog.json must declare `$schema` and `services` array');
        } else {
          diagnostics.push('ai-catalog.json parsed and has $schema and a services array');
        }
      } catch (err: any) {
        errors.push(`ai-catalog.json syntax error: ${err.message}`);
      }
    }

    // 9. Validate Anti-SPA 404 Route (not-found.tsx or 404.tsx)
    if (normalized.endsWith('not-found.tsx') || normalized.endsWith('404.tsx')) {
      const hasExport = content.includes('export default function');
      const has404 = content.includes('404');
      if (!hasExport || !has404) {
        errors.push('Anti-SPA 404 handler must default export a component declaring 404 status');
      } else {
        diagnostics.push('404 route default-exports a component and mentions 404');
      }
    }

    // 10. Validate middleware.ts
    if (normalized.endsWith('middleware.ts')) {
      const hasMiddlewareExport = content.includes('export function middleware');
      const hasVary = content.includes('Vary') || content.includes('Accept');
      if (!hasMiddlewareExport || !hasVary) {
        errors.push('Middleware must export a middleware function managing Vary/Accept headers');
      } else {
        diagnostics.push('middleware exports a middleware function and mentions Vary or Accept');
      }
    }

    // 11. Validate WebMCP Provider (WebMcpProvider.tsx)
    if (normalized.toLowerCase().endsWith('webmcpprovider.tsx') || normalized.toLowerCase().endsWith('webmcpprovider.jsx')) {
      const hasModelContext = content.includes('window.modelContext');
      const hasRegisterTool = content.includes('registerTool');
      const hasReadyEvent = content.includes('modelContextReady');

      if (!hasModelContext) {
        errors.push('WebMcpProvider component must register window.modelContext');
      } else {
        diagnostics.push('WebMcpProvider source mentions window.modelContext');
      }

      if (hasRegisterTool) {
        diagnostics.push('WebMcpProvider source mentions registerTool');
      }
      if (hasReadyEvent) {
        diagnostics.push('WebMcpProvider source mentions modelContextReady');
      }
    }

    const passed = errors.length === 0;
    const score = passed ? artifact.pointsImpact : 0;

    return {
      passed,
      score,
      diagnostics,
      errors,
    };
  }

  /**
   * Verify all mounted artifacts in the sandbox.
   */
  public verifyAll(artifacts: ProposedArtifact[]): SandboxVerificationResult {
    const allDiagnostics: string[] = [];
    const allErrors: string[] = [];
    let totalScore = 0;
    let allPassed = true;

    for (const a of artifacts) {
      const result = this.verifyArtifact(a);
      allDiagnostics.push(...result.diagnostics);
      allErrors.push(...result.errors);
      totalScore += result.score;
      if (!result.passed) {
        allPassed = false;
      }
    }

    return {
      passed: allPassed,
      score: totalScore,
      diagnostics: allDiagnostics,
      errors: allErrors,
    };
  }

  private normalizePath(p: string): string {
    return p.replace(/\\/g, '/').replace(/^\.\//, '');
  }
}
