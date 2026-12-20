/**
 * Documentation size report: what the project's markdown docs weigh, file by file.
 * Bytes and characters are measured from the files on disk. Token counts are an
 * estimate (characters / 4), labelled as such; no tokenizer is run. A dollar figure is
 * only given when the caller supplies a price.
 */

import { statSync } from 'node:fs';
import { join } from 'node:path';
import { indexDocumentation } from '../ast/docIndexer.js';

export const TOKEN_ESTIMATE_METHOD = 'estimate: ceil(characters / 4); no tokenizer was run, real counts vary by model';

export function estimateTokensCharsPer4(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}

export interface DocSizeFile {
  path: string;
  bytes: number;
  characters: number;
  estimatedTokens: number;
}

export interface DocSizeResult {
  target: string;
  filesFound: number;
  totalBytes: number;
  totalCharacters: number;
  totalEstimatedTokens: number;
  tokenEstimateMethod: string;
  files: DocSizeFile[];
  pricing?: {
    pricePerMillionInputTokensUsd: number;
    priceSource: 'caller-supplied';
    estimatedInputCostUsdToReadAllDocsOnce: number;
  };
  note?: string;
}

export function measureDocSize(root: string, pricePerMillionInputTokensUsd?: number): DocSizeResult {
  const index = indexDocumentation(root);
  const files: DocSizeFile[] = index.docs.map(d => {
    let bytes = Buffer.byteLength(d.content, 'utf-8');
    try {
      bytes = statSync(join(root, d.relativePath)).size;
    } catch {
      /* keep the in-memory byte length */
    }
    return {
      path: d.relativePath,
      bytes,
      characters: d.content.length,
      estimatedTokens: estimateTokensCharsPer4(d.content),
    };
  });
  files.sort((a, b) => b.bytes - a.bytes);

  const totalEstimatedTokens = files.reduce((n, f) => n + f.estimatedTokens, 0);
  const result: DocSizeResult = {
    target: root,
    filesFound: files.length,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    totalCharacters: files.reduce((n, f) => n + f.characters, 0),
    totalEstimatedTokens,
    tokenEstimateMethod: TOKEN_ESTIMATE_METHOD,
    files,
  };

  if (files.length === 0) {
    result.note = 'No markdown docs found in docs/, content/, documentation/, src/content/, src/docs/ or root README.md / API.md / ARCHITECTURE.md. Nothing was measured.';
  }

  if (typeof pricePerMillionInputTokensUsd === 'number' && pricePerMillionInputTokensUsd >= 0) {
    result.pricing = {
      pricePerMillionInputTokensUsd,
      priceSource: 'caller-supplied',
      estimatedInputCostUsdToReadAllDocsOnce: Number(((totalEstimatedTokens / 1_000_000) * pricePerMillionInputTokensUsd).toFixed(6)),
    };
  }

  return result;
}
