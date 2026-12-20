/**
 * Glintbase bundled MCP skills for the CLI's MCP server and `glintbase_install_skill`.
 * The skill content comes from @glintbase/scanner-core, the single copy shared with
 * scan.glintbase.dev and @glintbase/mcp.
 *
 * The CLI withholds the scanner-core skills listed in WITHHELD_SKILLS: they document the
 * removed flight simulator or state figures nothing measured. Re-include them once
 * scanner-core ships corrected copies.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { BUNDLED_SKILLS as CORE_BUNDLED_SKILLS, type BundledSkill } from '@glintbase/scanner-core';

export type { BundledSkill };

/** scanner-core skills the CLI does not serve, with the reason. */
export const WITHHELD_SKILLS: Record<string, string> = {
  'flight-simulator-replay': 'Documents glintbase_simulate_flight, which was removed because it reported results it never measured.',
  'token-tax-and-schema-optimizer': 'States unmeasured figures (e.g. sites "regularly exceed 12.5x" bloat).',
};

export const BUNDLED_SKILLS: Record<string, BundledSkill> = Object.fromEntries(
  Object.entries(CORE_BUNDLED_SKILLS).filter(([name]) => !(name in WITHHELD_SKILLS))
);

/**
 * Installs a bundled skill to the local repository filesystem.
 * Supports `.agents/skills/<name>/SKILL.md` or `.claude/skills/<name>/SKILL.md`.
 */
export function installSkillToDisk(skillName: string, targetBaseDir = '.agents/skills'): { installed: boolean; path: string; skill: BundledSkill } {
  const skill = BUNDLED_SKILLS[skillName];
  if (!skill) {
    if (skillName in WITHHELD_SKILLS) {
      throw new Error(`Skill "${skillName}" is not served by this CLI: ${WITHHELD_SKILLS[skillName]}`);
    }
    throw new Error(`Unknown skill: "${skillName}". Available skills: ${Object.keys(BUNDLED_SKILLS).join(', ')}`);
  }

  const skillFolder = resolve(process.cwd(), targetBaseDir, skill.name);
  if (!existsSync(skillFolder)) {
    mkdirSync(skillFolder, { recursive: true });
  }

  const skillFilePath = join(skillFolder, 'SKILL.md');
  writeFileSync(skillFilePath, skill.content.trim() + '\n', 'utf-8');

  return {
    installed: true,
    path: skillFilePath,
    skill,
  };
}

/**
 * Registers every served bundled skill on an MCP Server as:
 * 1. MCP Resources (skill://glintbase/<name>)
 * 2. MCP Prompts (optimize_<name>)
 */
export function registerSkillPromptsAndResources(server: McpServer): void {
  for (const skill of Object.values(BUNDLED_SKILLS)) {
    // 1. Register Resource
    server.resource(
      `skill-${skill.name}`,
      skill.uri,
      async () => ({
        contents: [
          {
            uri: skill.uri,
            mimeType: 'text/markdown',
            text: skill.content,
          },
        ],
      })
    );

    // 2. Register Prompt
    server.prompt(
      `optimize-${skill.name}`,
      skill.description,
      {
        target: z.string().optional().describe('Target codebase directory or URL to optimize'),
      },
      async ({ target }) => ({
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: `Please use the "${skill.title}" skill guidelines below to optimize ${target || 'this project'}:\n\n${skill.content}`,
            },
          },
        ],
      })
    );
  }
}

