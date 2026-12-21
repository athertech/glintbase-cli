---
name: token-tax-and-schema-optimizer
title: Doc Size & Schema Clarity
version: 4.0.0
---

# Doc Size & Schema Clarity

Agents read your docs inside a limited context window. Pages padded with navigation, scripts and repeated marketing copy cost context and push the useful part further away. Schemas without types or descriptions leave the agent to guess.

## 1. Measure what you serve
- Compare the raw HTML of a doc page with a clean Markdown version of the same page (for example via `llms.txt` / `llms-full.txt` or a `.md` route). The ratio of their sizes is your own number for how much overhead an agent pays; there is no universal target.
- Locally, `glintbase_measure_doc_size` (in `npx @glintbase/cli mcp`) reports bytes and characters per doc file. Its token counts are estimates (characters / 4); real counts depend on the model's tokenizer.

## 2. Keep docs compact
- Serve a Markdown version of key pages and list them in `/llms.txt`.
- Put the request/response contract near the top of a page, before long prose.
- Avoid repeating the same boilerplate on every page.

## 3. Write schemas that leave no guesswork
- **Give every property a type.** Never use `type: "object"` without `properties`.
- **List required fields** with `required: [...]`, so it is clear what may be omitted.
- **Describe every property**: format, unit and an example (`amount_cents`: "integer, US cents, e.g. 1999").
- **Use enums for closed sets**: `enum: ["USD", "EUR"]` instead of free text.
- **Make names and descriptions agree on units** (`timeout_ms` should not say "seconds").

Locally, `glintbase_lint_schemas` checks your `openapi.json`, `swagger.json` and MCP tool schemas for these issues and gives the file and JSON location of each.
