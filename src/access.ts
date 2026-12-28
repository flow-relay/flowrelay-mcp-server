/**
 * @license
 * Flow Relay MCP Server
 * Copyright (c) 2026 Adriano Sorbello (atrisorb) <https://github.com/atrisorb>
 * Licensed under GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)
 */

import { z } from 'zod';
import { FlowRelayAPI } from './api.js';
import type { ToolAccess } from './catalog.js';

const START_LIMIT_MS = 5_000;

const AccessSchema = z.object({ project_id: z.string().nullable(), scopes: z.array(z.string()) });

const PROJECT_KEY_ACCESS: ToolAccess = { projectBound: true, scopes: ['mcp:read', 'mcp:write', 'mcp:ai'] };

// Without an answer the list may be too long, never unsafe: the API still refuses what the key cannot do.
export async function readAccess(api: FlowRelayAPI, limitMs = START_LIMIT_MS): Promise<ToolAccess> {
  try {
    const { access } = await api.listProjects(limitMs);
    const parsed = AccessSchema.safeParse(access);
    if (parsed.success) return { projectBound: parsed.data.project_id !== null, scopes: parsed.data.scopes };
    console.error('Flow Relay did not say what this API key can do. Listing the tools of a full-access project key.');
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ');
    console.error(`Could not check what this API key can do: ${reason} Listing the tools of a full-access project key.`);
  }
  return PROJECT_KEY_ACCESS;
}
