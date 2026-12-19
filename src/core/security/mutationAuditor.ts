/**
 * Glintbase mutation route inventory.
 *
 * Lists state-changing routes (POST/PUT/PATCH/DELETE) found by the route scanner and,
 * for each, whether the handler's source file mentions an idempotency key. A mention is
 * a text match, not proof the key is enforced; no mention means "not found in source",
 * which may still be handled by middleware elsewhere. No request is sent to any route.
 */

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { scanRoutes, DiscoveredRoute } from '../../ast/routeScanner.js';
import { inspectWorkspaceGaps } from '../../session/agentBrain.js';

export interface EndpointSafetyFinding {
  path: string;
  method: string;
  file: string;
  /** Path contains a payment-like keyword (pay, charge, invoice, checkout, refund, transfer, billing, order). */
  financialKeywordInPath: boolean;
  /** Handler source mentions an idempotency key. null if the source file could not be read. */
  idempotencyKeyMentionedInHandler: boolean | null;
}

export interface MutationSafetyResult {
  target: string;
  method: string;
  totalRoutes: number;
  mutatingRoutesCount: number;
  idempotencyMentionedCount: number;
  idempotencyNotFoundCount: number;
  /** Mutating routes with a payment-like path and no idempotency mention in their handler. */
  reviewFirst: Array<{ method: string; path: string; file: string }>;
  findings: EndpointSafetyFinding[];
  findingsTruncated: boolean;
  recommendedMiddlewareCode: string;
}

const MUTATING = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
const FINANCIAL = ['pay', 'charge', 'invoice', 'checkout', 'refund', 'transfer', 'billing', 'order'];
const IDEMPOTENCY_RE = /idempotency[-_ ]?key|x-idempotency|idempotent/i;
const MAX_FINDINGS = 25;

export function auditMutationSafety(target = '.'): MutationSafetyResult {
  const root = resolve(process.cwd(), target);
  let routes: DiscoveredRoute[] = [];

  try {
    const gaps = inspectWorkspaceGaps(root);
    routes = scanRoutes(root, gaps.profile);
  } catch {
    // not a recognized framework workspace
  }

  const sourceCache = new Map<string, string | null>();
  const readSource = (file: string): string | null => {
    const abs = isAbsolute(file) ? file : join(root, file);
    if (!sourceCache.has(abs)) {
      try {
        sourceCache.set(abs, existsSync(abs) ? readFileSync(abs, 'utf-8') : null);
      } catch {
        sourceCache.set(abs, null);
      }
    }
    return sourceCache.get(abs)!;
  };

  const findings: EndpointSafetyFinding[] = [];
  for (const r of routes) {
    const method = r.method.toUpperCase();
    if (!MUTATING.has(method)) continue;
    const src = readSource(r.file);
    const paramMention = (r.parameters || []).some(p => /idempotenc/i.test(p.name));
    findings.push({
      path: r.path,
      method,
      file: (isAbsolute(r.file) ? relative(root, r.file) : r.file).replace(/\\/g, '/'),
      financialKeywordInPath: FINANCIAL.some(k => r.path.toLowerCase().includes(k)),
      idempotencyKeyMentionedInHandler: src === null ? (paramMention ? true : null) : paramMention || IDEMPOTENCY_RE.test(src),
    });
  }

  const mentioned = findings.filter(f => f.idempotencyKeyMentionedInHandler === true).length;
  const notFound = findings.filter(f => f.idempotencyKeyMentionedInHandler === false).length;

  const recommendedMiddlewareCode = `// Example idempotency guard (Next.js middleware). Adapt before use.
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function idempotencyMiddleware(request: NextRequest) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
    const idempotencyKey = request.headers.get('idempotency-key') || request.headers.get('x-idempotency-key');
    if (!idempotencyKey) {
      return NextResponse.json(
        {
          type: 'about:blank',
          title: 'Missing Idempotency-Key Header',
          status: 400,
          detail: 'State-changing requests must include an Idempotency-Key header so retries do not repeat the action.'
        },
        { status: 400 }
      );
    }
  }
  return NextResponse.next();
}
`;

  return {
    target: root,
    method: 'Route scan plus a text search of each mutating handler file for an idempotency key. No route was called; a mention is not proof of enforcement.',
    totalRoutes: routes.length,
    mutatingRoutesCount: findings.length,
    idempotencyMentionedCount: mentioned,
    idempotencyNotFoundCount: notFound,
    reviewFirst: findings
      .filter(f => f.financialKeywordInPath && f.idempotencyKeyMentionedInHandler !== true)
      .map(f => ({ method: f.method, path: f.path, file: f.file })),
    findings: findings.slice(0, MAX_FINDINGS),
    findingsTruncated: findings.length > MAX_FINDINGS,
    recommendedMiddlewareCode,
  };
}
