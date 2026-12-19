/**
 * Glintbase soft-404 canary check.
 *
 * URL target: requests one random path that should not exist and reports the HTTP status
 * the server actually returned. A 200 with an HTML shell is a soft-404.
 *
 * Directory target: no request is made. It reports whether a dedicated 404 handler file
 * exists. That is a file check, not a status measurement, so no status code is reported.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchResource } from '@glintbase/scanner-core';

export type CanaryVerdict =
  | 'SECURE'            // URL: canary path returned 404 or 410
  | 'CRITICAL'          // URL: canary path returned 200 with an HTML shell
  | 'INCONCLUSIVE'      // URL: some other status, or 200 without an HTML shell
  | 'UNREACHABLE'       // URL: the request failed (DNS, connect, timeout, blocked)
  | 'HANDLER_FOUND'     // Directory: a 404 handler file exists
  | 'NO_HANDLER_FOUND'; // Directory: no 404 handler file found

export interface CanaryAuditResult {
  target: string;
  isLocal: boolean;
  method: 'http-probe' | 'file-check';
  /** URL mode only: the path that was requested. */
  probeUrl?: string;
  /** HTTP status the server returned; null when no response was received or no request was made. */
  canaryStatusCode: number | null;
  /** URL mode: true/false from the response. Directory mode: null (not measured). */
  spaLeakDetected: boolean | null;
  riskGrade: CanaryVerdict;
  /** Directory mode: the file that matched, if any. */
  handlerPath?: string;
  findings: string[];
  remediationSnippet?: string;
}

const HANDLER_PATTERNS = [/\.status\(\s*404\s*\)/, /statusCode\s*=\s*404/, /\bnotFoundHandler\b/, /\bnotFound\s*\(/, /status:\s*404\b/];

export async function auditCanaryRoutes(target = '.'): Promise<CanaryAuditResult> {
  const isUrl = /^https?:\/\//i.test(target);

  if (isUrl) {
    const baseUrl = target.replace(/\/$/, '');
    const canaryPath = `/glintbase-canary-probe-${Date.now()}`;
    const probeUrl = `${baseUrl}${canaryPath}`;

    let statusCode: number | null = null;
    let body = '';
    let contentType = '';
    let error: string | undefined;

    try {
      const res = await fetchResource(probeUrl, { timeoutMs: 4000, allowErrorBody: true });
      statusCode = typeof res.httpStatus === 'number' ? res.httpStatus : null;
      body = res.body || '';
      contentType = res.contentType || '';
      if (statusCode === null) error = res.error || res.status;
    } catch (err: any) {
      error = err?.message || 'request failed';
    }

    const looksHtml = /text\/html/i.test(contentType) || /<!doctype html|<html[\s>]/i.test(body);
    const findings: string[] = [];
    let riskGrade: CanaryVerdict;
    let spaLeakDetected: boolean | null;

    if (statusCode === null) {
      riskGrade = 'UNREACHABLE';
      spaLeakDetected = null;
      findings.push(`No HTTP response from ${probeUrl}${error ? ` (${error})` : ''}. Nothing was measured.`);
    } else if (statusCode === 200 && looksHtml) {
      riskGrade = 'CRITICAL';
      spaLeakDetected = true;
      findings.push(`Nonexistent path "${canaryPath}" returned HTTP 200 with an HTML page (soft-404).`);
      findings.push('An agent that requests a wrong path gets a normal-looking page instead of an error.');
    } else if (statusCode === 404 || statusCode === 410) {
      riskGrade = 'SECURE';
      spaLeakDetected = false;
      findings.push(`Nonexistent path "${canaryPath}" returned HTTP ${statusCode}.`);
    } else {
      riskGrade = 'INCONCLUSIVE';
      spaLeakDetected = false;
      findings.push(`Nonexistent path "${canaryPath}" returned HTTP ${statusCode}${looksHtml ? ' with HTML' : ''}; expected 404 or 410.`);
    }

    return {
      target,
      isLocal: false,
      method: 'http-probe',
      probeUrl,
      canaryStatusCode: statusCode,
      spaLeakDetected,
      riskGrade,
      findings,
      remediationSnippet: riskGrade === 'CRITICAL'
        ? 'Make the catch-all route return a real HTTP 404 for unknown docs and API paths.'
        : undefined,
    };
  }

  // Directory: file existence check only, no request is made.
  const root = resolve(process.cwd(), target);
  const candidates = [
    join(root, 'app', 'not-found.tsx'),
    join(root, 'app', 'not-found.jsx'),
    join(root, 'src', 'app', 'not-found.tsx'),
    join(root, 'src', 'app', 'not-found.jsx'),
    join(root, 'pages', '404.tsx'),
    join(root, 'pages', '404.jsx'),
    join(root, 'src', 'pages', '404.tsx'),
  ];

  let handlerPath = candidates.find(c => existsSync(c)) || '';

  if (!handlerPath) {
    const serverFiles = [join(root, 'server.js'), join(root, 'server.ts'), join(root, 'src', 'index.ts'), join(root, 'src', 'app.ts')];
    for (const sf of serverFiles) {
      if (!existsSync(sf)) continue;
      const code = readFileSync(sf, 'utf-8');
      if (HANDLER_PATTERNS.some(re => re.test(code))) {
        handlerPath = sf;
        break;
      }
    }
  }

  const found = Boolean(handlerPath);
  const findings = found
    ? [
        `404 handler found at "${handlerPath}".`,
        'This is a file check only. No request was made, so the status a deployed site returns is not known. Run this tool against the live URL to measure it.',
      ]
    : [
        'No 404 handler file found (app/not-found.tsx, pages/404.tsx, or a 404 response in server.js/server.ts/src/index.ts/src/app.ts).',
        'This is a file check only. No request was made. Run this tool against the live URL to measure what unknown paths return.',
      ];

  return {
    target: root,
    isLocal: true,
    method: 'file-check',
    canaryStatusCode: null,
    spaLeakDetected: null,
    riskGrade: found ? 'HANDLER_FOUND' : 'NO_HANDLER_FOUND',
    ...(found ? { handlerPath } : {}),
    findings,
    remediationSnippet: found
      ? undefined
      : 'Generate a 404 handler with `glintbase_generate_artifact` and spec="not-found".',
  };
}
