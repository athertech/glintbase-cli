/**
 * Glintbase agent auth handbook check.
 *
 * Reads /auth.md (from disk, or with a real GET for a URL) and reports which auth schemes
 * and endpoints it *mentions*. Mentions are keyword matches on the text: they say what the
 * handbook documents, not that an endpoint exists or works. For a URL, the RFC 9728
 * discovery document is also requested and its real HTTP status reported. No token
 * endpoint, revocation endpoint or rate-limit header is requested.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fetchResource } from '@glintbase/scanner-core';

export interface AgentAuthVerificationResult {
  target: string;
  isLocal: boolean;
  method: string;
  hasAuthHandbook: boolean;
  /** Where auth.md was read from (file path or URL). */
  handbookSource?: string;
  /** URL mode: HTTP status of the auth.md request (null if no response). */
  handbookHttpStatus?: number | null;
  hasFrontmatter: boolean;
  /** Schemes whose names appear in auth.md. */
  authSchemesMentioned: string[];
  /** Endpoint kinds whose keywords appear in auth.md. Not requested. */
  endpointsMentioned: Array<'token' | 'discovery' | 'revocation' | 'registration'>;
  rateLimitMentioned: boolean;
  /** RFC 9728 discovery document: URL mode is a real GET, directory mode a file check. */
  discoveryDocument: {
    checked: string;
    found: boolean;
    httpStatus?: number | null;
  };
  /** STRUCTURED = auth.md has frontmatter and mentions a Bearer or API-key scheme. Text-based, not a conformance test. */
  handbookStatus: 'STRUCTURED' | 'INCOMPLETE' | 'MISSING';
  findings: string[];
  remediationCommand?: string;
}

export async function verifyAgentAuth(target = '.'): Promise<AgentAuthVerificationResult> {
  const isUrl = /^https?:\/\//i.test(target);
  let authContent = '';
  let handbookSource: string | undefined;
  let handbookHttpStatus: number | null | undefined;
  let discoveryDocument: AgentAuthVerificationResult['discoveryDocument'];

  if (isUrl) {
    const baseUrl = target.replace(/\/$/, '');
    const authUrl = `${baseUrl}/auth.md`;
    handbookHttpStatus = null;
    try {
      const res = await fetchResource(authUrl, { timeoutMs: 3000 });
      handbookHttpStatus = typeof res.httpStatus === 'number' ? res.httpStatus : null;
      if (res.ok && res.body) {
        authContent = res.body;
        handbookSource = authUrl;
      }
    } catch {
      /* no response */
    }

    const discUrl = `${baseUrl}/.well-known/oauth-protected-resource`;
    discoveryDocument = { checked: discUrl, found: false, httpStatus: null };
    try {
      const disc = await fetchResource(discUrl, { timeoutMs: 2500 });
      discoveryDocument.httpStatus = typeof disc.httpStatus === 'number' ? disc.httpStatus : null;
      discoveryDocument.found = Boolean(disc.ok && disc.body);
    } catch {
      /* no response */
    }
  } else {
    const root = resolve(process.cwd(), target);
    for (const c of [join(root, 'public', 'auth.md'), join(root, 'auth.md'), join(root, '.well-known', 'auth.md')]) {
      if (existsSync(c)) {
        handbookSource = c;
        authContent = readFileSync(c, 'utf-8');
        break;
      }
    }
    const discPath = join(root, '.well-known', 'oauth-protected-resource');
    discoveryDocument = {
      checked: `${discPath}[.json] (file check)`,
      found: existsSync(discPath) || existsSync(`${discPath}.json`),
    };
  }

  const base = {
    target,
    isLocal: !isUrl,
    method: isUrl
      ? 'GET /auth.md and GET /.well-known/oauth-protected-resource; auth.md content checked by keyword'
      : 'Read auth.md from disk; content checked by keyword; discovery document checked by file existence',
    ...(handbookHttpStatus !== undefined ? { handbookHttpStatus } : {}),
    discoveryDocument,
  };

  if (!authContent) {
    return {
      ...base,
      hasAuthHandbook: false,
      hasFrontmatter: false,
      authSchemesMentioned: [],
      endpointsMentioned: [],
      rateLimitMentioned: false,
      handbookStatus: 'MISSING',
      findings: [isUrl ? `No auth.md served at ${target.replace(/\/$/, '')}/auth.md.` : 'No auth.md found at the project root, public/ or .well-known/.'],
      remediationCommand: 'glintbase generate auth',
    };
  }

  const lower = authContent.toLowerCase();
  const hasFrontmatter = authContent.trimStart().startsWith('---');

  const authSchemesMentioned: string[] = [];
  if (/\bbearer\b/.test(lower)) authSchemesMentioned.push('bearer_token');
  if (/api[_ -]?key/.test(lower)) authSchemesMentioned.push('api_key');
  if (lower.includes('client_credentials')) authSchemesMentioned.push('oauth2_client_credentials');
  if (lower.includes('service_auth')) authSchemesMentioned.push('service_auth');

  const endpointsMentioned: AgentAuthVerificationResult['endpointsMentioned'] = [];
  if (/\/token\b|token_endpoint|token:/.test(lower)) endpointsMentioned.push('token');
  if (lower.includes('oauth-protected-resource') || lower.includes('discovery:')) endpointsMentioned.push('discovery');
  if (/\brevo(ke|cation)\b/.test(lower)) endpointsMentioned.push('revocation');
  if (lower.includes('client registration') || /\/register\b|registration_endpoint/.test(lower)) endpointsMentioned.push('registration');

  const rateLimitMentioned = /rate[- ]?limit/.test(lower);
  const hasBearerOrKey = authSchemesMentioned.includes('bearer_token') || authSchemesMentioned.includes('api_key');
  const handbookStatus = hasFrontmatter && hasBearerOrKey ? 'STRUCTURED' : 'INCOMPLETE';

  const findings: string[] = [
    hasFrontmatter ? 'auth.md starts with YAML frontmatter.' : 'auth.md has no YAML frontmatter.',
    authSchemesMentioned.length > 0
      ? `auth.md mentions these schemes: ${authSchemesMentioned.join(', ')}.`
      : 'auth.md does not mention a Bearer, API key or client-credentials scheme.',
    endpointsMentioned.length > 0
      ? `auth.md mentions these endpoint kinds: ${endpointsMentioned.join(', ')}. They were not requested.`
      : 'auth.md does not mention a token, discovery, revocation or registration endpoint.',
    discoveryDocument.found
      ? `RFC 9728 discovery document found (${discoveryDocument.checked}).`
      : `No RFC 9728 discovery document at ${discoveryDocument.checked}${discoveryDocument.httpStatus ? ` (HTTP ${discoveryDocument.httpStatus})` : ''}.`,
  ];

  return {
    ...base,
    hasAuthHandbook: true,
    handbookSource,
    hasFrontmatter,
    authSchemesMentioned,
    endpointsMentioned,
    rateLimitMentioned,
    handbookStatus,
    findings,
    remediationCommand: handbookStatus === 'INCOMPLETE' ? 'glintbase generate auth' : undefined,
  };
}
