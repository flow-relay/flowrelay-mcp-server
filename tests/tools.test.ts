import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { readAccess } from '../src/access.js';
import { FlowRelayAPI } from '../src/api.js';
import { limitTools, type ToolAccess } from '../src/catalog.js';
import { createFlowRelayServer } from '../src/server.js';

const API_KEY = 'fr_test_key';
const PROJECT_KEY = 'fr_project_key';
const LEGACY_KEY = 'fr_legacy_key';
const SLOW_KEY = 'fr_slow_key';
const READ_KEY = 'fr_read_key';
const LEGACY_SENTENCE = 'This API key is no longer supported. API keys are now scoped to one project. Create a new key in Settings > API keys: https://www.flowrelay.it/settings#api-keys';
const ACCOUNT_LEVEL_SENTENCE = 'This API key is scoped to one project and this request reads account-level data. Use the OAuth connector or the web app instead.';
const OTHER_PROJECT_SENTENCE = 'This API key is scoped to one project and cannot reach another one. Use a key created for that project.';

const PROJECTS = {
  account_type: 'business',
  organizations: [{ id: 'org-1', name: 'Acme', slug: 'acme', role: 'admin', is_temporary_admin: false }],
  projects: [
    {
      id: 'e6a1f4d2-0c3b-4f8e-9a71-2b6c5d8e9f01', name: 'Relay web', slug: 'relay-web', description: '',
      organization_id: null, organization_name: null, organization_slug: null,
      project_type: 'personal', access_role: 'owner', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
    },
    {
      id: '7d2c9b10-5e4a-4c1f-8b3d-0a9e8f7c6b52', name: 'Billing', slug: 'billing', description: '',
      organization_id: 'org-1', organization_name: 'Acme', organization_slug: 'acme',
      project_type: 'organization', access_role: 'admin', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
    },
  ],
};

const HANDOFF = {
  id: 'handoff-1', user_id: 'user-1', project_id: PROJECTS.projects[1].id, project_name: 'Billing',
  title: 'Billing handoff', summary: 'Invoices moved to Paddle.', status: 'active', sources: ['github'],
  key_changes: [], decisions: [], next_steps: [], open_questions: [], related_event_ids: [],
  created_at: '2026-09-10T10:00:00Z', markdown: '# Billing handoff\n\nInvoices moved to Paddle.\n',
};

const WORK_ITEM = {
  id: '4b8e2f1a-9c3d-4e5f-8a7b-6c5d4e3f2a10', key: 'BI-7', number: 7, title: 'Move invoices to Paddle', kind: 'task',
  status: 'in_progress', blocked: false, priority: 3, isSummary: false, parentId: null, percentComplete: 40,
  start: '2026-09-28T08:00', finish: '2026-10-02T17:00', deadline: null, durationMinutes: 2400, critical: true,
  assignees: [{ userId: 'user-1', name: 'Ada Rossi' }], version: 12, updatedAt: '2026-09-28T09:00:00Z',
  url: 'https://www.flowrelay.it/business/organizations/acme/projects/billing/work?item=BI-7',
  description: 'Replace the legacy invoice job.', predecessors: [{ key: 'BI-3', type: 'fs', lagMinutes: 0 }], successors: [],
  evidence: [{ source: 'github', kind: 'commit', title: 'BI-7 switch invoice webhook', url: 'https://github.com/acme/billing/commit/abc', occurredAt: '2026-09-28T08:30:00Z' }],
  commentCount: 2,
};

const SUGGESTIONS = [
  { id: '0f3e1d2c-4b5a-4987-8a6b-5c4d3e2f1a09', type: 'status_change', item: 'BI-7', payload: { from: 'in_progress', to: 'in_review', reason: 'Pull request opened: acme/billing#41' }, origin: 'evidence_rule', forYou: true, createdAt: '2026-09-28T10:00:00Z' },
  { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', type: 'dependency', item: 'BI-7', payload: { predecessor: 'BI-3', successor: 'BI-7', type: 'fs', reason: 'Linked as blocking in Jira' }, origin: 'mirror_link', forYou: false, createdAt: '2026-09-28T09:00:00Z' },
];

const EVM = {
  currency: 'EUR', statusDate: '2026-09-29', baseline: 0, actualsFrom: 'timesheets', plannedCostCents: 4820000, actualCostCents: 2130000, budgetCents: 5000000,
  earnedValue: {
    budgetAtCompletionCents: 4800000, plannedValueCents: 2400000, earnedValueCents: 2160000, actualCostCents: 2130000, scheduleVarianceCents: -240000,
    costVarianceCents: 30000, spi: 0.9, cpi: 1.01, tcpi: 0.99,
    estimateAtCompletionCents: { cpi: 4733000, budgetRate: 4770000, cpiSpi: 4818000 }, estimateToCompleteCents: 2603000, varianceAtCompletionCents: 67000,
  },
};

const RAID = [
  { id: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a', number: 4, type: 'risk', title: 'Payment provider certification may slip', description: '', status: 'open', probability: 3, impact: 5, score: 15, response: 'Book the slot now', ownerId: null, dueOn: '2026-10-16', item: 'BI-7', createdAt: '2026-09-28T09:10:00Z' },
  { id: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', number: 3, type: 'decision', title: 'Use Paddle for invoices', description: '', status: 'closed', probability: null, impact: null, score: null, response: '', ownerId: null, dueOn: null, item: null, createdAt: '2026-09-20T09:10:00Z' },
];

const PORTFOLIO = {
  organizationId: '4b1f0c6e-2a3d-4e5f-8a9b-0c1d2e3f4a5b',
  projects: [
    {
      id: 'p-1', key: 'BI', name: 'Billing', status: 'active', programId: 'g-1', percentComplete: 61.6,
      projectStart: '2026-08-03T08:00', scheduledFinish: '2026-12-18T17:00', targetFinish: '2026-12-11T17:00', openRisks: 3,
      nextMilestone: { ref: 'BI-14', title: 'Design freeze', finish: '2026-10-09T17:00' },
      health: { verdict: 'amber', overridden: true, comment: 'Waiting on the vendor', schedule: 'amber', scope: null, delivery: 'green', computedOn: '2026-09-29', slipWorkingDays: 5, overdueItems: 2, openItems: 31 },
    },
    {
      id: 'p-2', key: 'WEB', name: 'Website', status: 'active', programId: null, percentComplete: null,
      projectStart: null, scheduledFinish: null, targetFinish: null, openRisks: 0, nextMilestone: null, health: null,
    },
  ],
  programs: [{ id: 'g-1', name: 'Growth' }],
  dependencies: [{ from: 'p-2', to: 'p-1', count: 2 }],
};

const FORECAST = {
  mode: 'schedule', uncertainty: 'medium', iterations: 2000,
  project: { plan: '2026-12-18T17:00', target: '2026-12-11T17:00', p50: '2026-12-22T17:00', p80: '2027-01-08T17:00', p95: '2027-01-20T17:00', chance: 0.18 },
  milestones: [{ ref: 'BI-14', title: 'Design freeze', plan: '2026-10-09T17:00', deadline: null, p50: '2026-10-12T17:00', p80: '2026-10-16T17:00', p95: '2026-10-23T17:00', chance: 0.31 }],
  critical: [{ ref: 'BI-7', title: 'Invoice webhook', index: 0.92 }],
};

const WHATIF = {
  explanation: 'Made the payment integration three weeks longer.',
  changes: ['Set BI-7 to 3w'],
  left_out: [],
  comparison: {
    projectFinish: { now: '2026-12-18T17:00', scenario: '2027-01-08T17:00', deltaWorkingDays: 15 },
    milestones: [{ ref: 'BI-14', title: 'Design freeze', now: '2026-10-09T17:00', scenario: '2026-10-30T17:00', deltaWorkingDays: 15 }],
    moved: 4, criticalBecame: 1, criticalLeft: 0, warnings: 0,
  },
  errors: [],
};

const AUTOMATIONS = {
  automations: [
    { id: 'a1', name: 'Close out', enabled: true, summary: 'When an item moves to Done: notify the assignees.', runCount: 4, lastRunAt: '2026-09-28T10:00:00Z', lastStatus: 'ok' },
    { id: 'a2', name: 'Weekly nudge', enabled: false, summary: 'Run every Friday at 08:00: notify the project managers.', runCount: 0, lastRunAt: null, lastStatus: null },
  ],
};

const APPROVALS = {
  approvals: [
    { id: 'ap1', kind: 'scope', title: 'Move the launch by one week', note: 'Vendor delay', summary: ['Change duration of BI-7 "Launch"'], status: 'pending', requestedBy: 'Ada Lovelace', decidedBy: null, decidedAt: null, decisionNote: null, createdAt: '2026-09-28T09:00:00Z' },
    { id: 'ap2', kind: 'baseline', title: 'Save baseline 1', note: '', summary: ['Save baseline 1 as "Q3"'], status: 'rejected', requestedBy: 'Bob', decidedBy: 'Cy', decidedAt: '2026-09-27T09:00:00Z', decisionNote: 'Wait for the review', createdAt: '2026-09-26T09:00:00Z' },
  ],
};

const TEMPLATES = { templates: [{ id: 't1', kind: 'item', name: 'Release checklist', description: 'Steps before a release', itemCount: 6 }] };

const PLAN_REVIEW = { id: 'ins-1', kind: 'plan_review', title: 'Billing plan review', summary: 'Two items are behind.', markdown: '# Billing plan review\n\nTwo items are behind.\n' };

interface Captured { method: string; url: string; auth: string | undefined; body: string }
const captured: Captured[] = [];

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => resolve(data));
  });
}

let busyPolls = 0;
let http: Server;
let baseUrl: string;
let client: Client;

before(async () => {
  http = createServer(async (req, res) => {
    const body = await readBody(req);
    captured.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body });
    const path = (req.url ?? '').split('?')[0];
    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (req.headers.authorization === `Bearer ${LEGACY_KEY}`) {
      return reply(401, { error: LEGACY_SENTENCE, code: 'api_key_unsupported', settings_url: 'https://www.flowrelay.it/settings#api-keys' });
    }
    if (req.headers.authorization === `Bearer ${SLOW_KEY}`) return;
    if (req.headers.authorization === `Bearer ${READ_KEY}`) {
      return reply(200, { access: { kind: 'api_key', project_id: PROJECTS.projects[1].id, scopes: ['mcp:read'] }, ...PROJECTS, projects: [PROJECTS.projects[1]] });
    }
    if (req.headers.authorization === `Bearer ${PROJECT_KEY}`) {
      const requested = new URLSearchParams((req.url ?? '').split('?')[1]).get('project_id');
      if (requested && requested !== PROJECTS.projects[1].id) return reply(403, { error: OTHER_PROJECT_SENTENCE, code: 'project_scope_mismatch' });
      if (path === '/api/v1/portfolio' || path === '/api/v1/integrations/untracked') return reply(403, { error: ACCOUNT_LEVEL_SENTENCE, code: 'project_scope_unsupported' });
      if (path === '/api/v1/projects') return reply(200, { ...PROJECTS, projects: [PROJECTS.projects[1]] });
    } else if (req.headers.authorization !== `Bearer ${API_KEY}`) return reply(401, { error: 'Unauthorized' });
    if (path === '/api/v1/projects') return reply(200, PROJECTS);
    if (path === '/api/v1/events') return reply(200, { events: [{ id: 'ev-1', source: 'github', event_type: 'push', title: 'Push to main', content: '', created_at: '2026-09-10T09:00:00Z' }] });
    if (path === '/api/v1/handoffs' && req.method === 'POST') return reply(202, { jobId: 'job-1', status: 'pending' });
    if (path === '/api/v1/handoffs' && req.method === 'GET') return reply(200, { handoffs: [HANDOFF] });
    if (path === '/api/v1/portfolio') return reply(200, PORTFOLIO);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/automations`) return reply(200, AUTOMATIONS);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/approvals` && req.method === 'GET') return reply(200, APPROVALS);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/approvals` && req.method === 'POST') return reply(201, { id: 'ap3', status: 'pending' });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/templates`) return reply(200, TEMPLATES);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/templates/t1/apply` && req.method === 'POST') return reply(201, { created: 6, version: 42 });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/forecast`) return reply(200, FORECAST);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/whatif` && req.method === 'POST') return reply(200, WHATIF);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/evm`) return reply(200, EVM);
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/raid` && req.method === 'POST') return reply(201, { id: 'raid-new', number: 5 });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/raid`) return reply(200, { entries: RAID });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/suggestions/${SUGGESTIONS[0].id}` && req.method === 'POST') return reply(200, { status: 'accepted' });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/approvals/ap1` && req.method === 'PATCH') return reply(200, { status: 'approved', batchId: 'batch-1' });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/work-items/BI-9` && req.method === 'DELETE') {
      res.writeHead(204);
      return res.end();
    }
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/insights/plan_review` && req.method === 'POST') return reply(202, { jobId: 'job-2', status: 'pending' });
    if (path === '/api/v1/jobs/job-2') return reply(200, { job: { id: 'job-2', status: 'completed', result_kind: 'insight', error: null }, result: PLAN_REVIEW });
    if (path === '/api/v1/jobs/job-cancelled') return reply(200, { job: { id: 'job-cancelled', status: 'cancelled', result_kind: null, error: null }, result: null });
    if (path === '/api/v1/jobs/job-busy') {
      busyPolls += 1;
      return busyPolls === 1 ? reply(429, { error: 'Too many requests' }) : reply(200, { job: { id: 'job-busy', status: 'completed', result_kind: 'handoff', error: null }, result: HANDOFF });
    }
    if (path === '/api/v1/jobs/job-1') return reply(200, { job: { id: 'job-1', status: 'completed', result_kind: 'handoff', error: null }, result: HANDOFF });
    if (path === '/api/v1/discord/channels') return reply(403, { error: 'Discord is not connected' });
    const billing = `/api/v1/projects/${PROJECTS.projects[1].id}/work-items`;
    if (path === billing && req.method === 'GET') return reply(200, { timezone: 'Europe/Rome', items: [WORK_ITEM], nextCursor: 7 });
    if (path === billing && req.method === 'POST') return reply(201, { item: { ...WORK_ITEM, key: 'BI-8', title: JSON.parse(body).title } });
    if (path === `${billing}/BI-7` && req.method === 'GET') return reply(200, { timezone: 'Europe/Rome', item: WORK_ITEM });
    if (path === `${billing}/BI-7` && req.method === 'PATCH') return reply(200, { item: { ...WORK_ITEM, ...JSON.parse(body) } });
    if (path === `/api/v1/projects/${PROJECTS.projects[1].id}/suggestions`) return reply(200, { suggestions: SUGGESTIONS });
    if (path === `${billing}/BI-7/evidence` && req.method === 'POST') return reply(201, { linked: true, url: JSON.parse(body).url });
    if (path === '/api/v1/my-work') {
      return reply(200, { items: [{ ...WORK_ITEM, project: { id: PROJECTS.projects[1].id, name: 'Billing', timezone: 'Europe/Rome' } }] });
    }
    return reply(404, { error: `Unhandled ${path}` });
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  assert.ok(address && typeof address === 'object');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const server = createFlowRelayServer(new FlowRelayAPI(API_KEY, baseUrl), null);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

after(async () => {
  await client.close();
  http.close();
  http.closeAllConnections();
});

function textOf(result: Awaited<ReturnType<Client['callTool']>>) {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((c) => c.text ?? '').join('\n');
}

const DESTRUCTIVE_TOOLS = new Set(['delete_work_item', 'update_work_item', 'resolve_suggestion', 'decide_approval', 'discord_send_message']);

describe('tool surface', () => {
  test('declares 40 tools, each with all four annotation hints', async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 40);
    for (const tool of tools) {
      for (const hint of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
        assert.equal(typeof tool.annotations?.[hint], 'boolean', `${tool.name} missing ${hint}`);
      }
      assert.equal(tool.annotations?.destructiveHint, DESTRUCTIVE_TOOLS.has(tool.name), `${tool.name} destructive hint`);
      if (tool.annotations?.readOnlyHint) assert.equal(tool.annotations.destructiveHint, false, `${tool.name} is read-only and destructive`);
    }
  });

  test('every tool has a readable sentence-case title and a name of at most 64 characters', async () => {
    const { tools } = await client.listTools();
    const titles = new Set<string>();
    for (const tool of tools) {
      assert.ok(tool.name.length <= 64, `${tool.name} is longer than 64 characters`);
      assert.equal(typeof tool.title, 'string', `${tool.name} has no title`);
      const title = tool.title as string;
      assert.ok(title.length >= 3 && title.length <= 60 && title === title.trim(), `${tool.name} title length`);
      assert.match(title, /^[A-Z]/, `${tool.name} title starts with a capital`);
      assert.doesNotMatch(title, /\./, `${tool.name} title punctuation`);
      assert.ok(!title.includes(String.fromCharCode(0x2014)), `${tool.name} title has an em dash`);
      assert.doesNotMatch(title, /^[A-Z][a-z]+( [A-Z][a-z]+)+$/, `${tool.name} title is in title case`);
      assert.ok(!titles.has(title), `${tool.name} repeats the title "${title}"`);
      titles.add(title);
      assert.ok(tool.description && tool.description.length > 20, `${tool.name} has no description`);
    }
  });

  test('a tool that deletes, overwrites or sends something out for good asks the client to confirm', async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t.annotations]));
    for (const name of DESTRUCTIVE_TOOLS) {
      assert.equal(byName.get(name)?.destructiveHint, true, name);
      assert.equal(byName.get(name)?.readOnlyHint, false, name);
    }
    for (const name of ['discord_send_message', 'resolve_suggestion', 'decide_approval']) assert.equal(byName.get(name)?.idempotentHint, false, name);
    for (const name of ['update_work_item', 'delete_work_item']) assert.equal(byName.get(name)?.idempotentHint, true, name);
    assert.equal(byName.get('discord_send_message')?.openWorldHint, true);
  });

  test('declares three prompts and the two resource templates', async () => {
    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map((p) => p.name).sort(), ['handoff_for_branch', 'onboard_me', 'weekly_status']);
    const { resourceTemplates } = await client.listResourceTemplates();
    assert.deepEqual(resourceTemplates.map((t) => t.uriTemplate).sort(), ['flowrelay://jobs/{job_id}', 'flowrelay://projects/{project_id}/handoffs/latest']);
  });

  test('read tools are read-only, generation tools are not', async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t.annotations]));
    for (const name of ['list_projects', 'list_handoffs', 'list_events', 'list_filter_options', 'discord_list_channels', 'ask_project']) {
      assert.equal(byName.get(name)?.readOnlyHint, true, name);
    }
    for (const name of ['generate_handoff', 'generate_architecture_insight', 'discord_send_message']) {
      assert.equal(byName.get(name)?.readOnlyHint, false, name);
      assert.equal(byName.get(name)?.idempotentHint, false, name);
    }
    assert.equal(byName.get('set_active_project')?.openWorldHint, false);
    for (const name of ['list_work_items', 'get_work_item', 'list_my_work', 'list_suggestions']) {
      assert.equal(byName.get(name)?.readOnlyHint, true, name);
    }
    assert.equal(byName.get('create_work_item')?.idempotentHint, false);
    assert.equal(byName.get('update_work_item')?.readOnlyHint, false);
    assert.equal(byName.get('update_work_item')?.idempotentHint, true);
    assert.equal(byName.get('link_evidence')?.readOnlyHint, false);
    assert.equal(byName.get('link_evidence')?.idempotentHint, true);
    for (const name of ['list_raid', 'get_earned_value', 'get_portfolio', 'get_forecast', 'list_automations', 'list_templates']) assert.equal(byName.get(name)?.readOnlyHint, true, name);
    assert.equal(byName.get('list_approvals')?.readOnlyHint, true);
    assert.equal(byName.get('request_change')?.readOnlyHint, false);
    assert.equal(byName.get('request_change')?.idempotentHint, false);
    assert.equal(byName.get('apply_template')?.readOnlyHint, false);
    assert.equal(byName.get('apply_template')?.idempotentHint, false);
    assert.equal(byName.get('plan_whatif')?.readOnlyHint, false);
    assert.equal(byName.get('plan_whatif')?.idempotentHint, false);
    assert.equal(byName.get('generate_plan_review')?.readOnlyHint, false);
    assert.equal(byName.get('generate_plan_review')?.idempotentHint, false);
  });
});

describe('prompts and resources', () => {
  test('handoff_for_branch names the branch and the tools to call', async () => {
    const { messages } = await client.getPrompt({ name: 'handoff_for_branch', arguments: { branch: 'release/2.0' } });
    const text = (messages[0].content as { text: string }).text;
    assert.match(text, /release\/2\.0/);
    assert.match(text, /list_filter_options/);
    assert.match(text, /generate_handoff/);
  });

  test('onboard_me carries the role and the optional focus', async () => {
    const { messages } = await client.getPrompt({ name: 'onboard_me', arguments: { role: 'backend engineer', focus: 'billing' } });
    const text = (messages[0].content as { text: string }).text;
    assert.match(text, /backend engineer/);
    assert.match(text, /focus_area "billing"/);
    const plain = (await client.getPrompt({ name: 'onboard_me', arguments: { role: 'designer' } })).messages[0].content as { text: string };
    assert.doesNotMatch(plain.text, /focus_area/);
  });

  test('the latest handoff resource reads the first active handoff as Markdown', async () => {
    const result = await client.readResource({ uri: `flowrelay://projects/${PROJECTS.projects[1].id}/handoffs/latest` });
    assert.equal(result.contents[0].mimeType, 'text/markdown');
    assert.equal((result.contents[0] as { text: string }).text, HANDOFF.markdown);
  });
});

describe('tool calls', () => {
  test('every request carries the bearer API key', async () => {
    await client.callTool({ name: 'list_projects', arguments: {} });
    assert.ok(captured.length > 0);
    for (const req of captured) assert.equal(req.auth, `Bearer ${API_KEY}`);
  });

  test('list_projects renders every accessible project with its id', async () => {
    const text = textOf(await client.callTool({ name: 'list_projects', arguments: {} }));
    for (const project of PROJECTS.projects) {
      assert.match(text, new RegExp(project.name));
      assert.match(text, new RegExp(project.id));
    }
  });

  test('generate_handoff without a project explains what to do instead of throwing', async () => {
    const result = await client.callTool({ name: 'generate_handoff', arguments: {} });
    assert.match(textOf(result), /A project is required/);
  });

  test('set_active_project makes get_workspace_context report that scope', async () => {
    const target = PROJECTS.projects[1];
    await client.callTool({ name: 'set_active_project', arguments: { project_id: target.id } });
    const text = textOf(await client.callTool({ name: 'get_workspace_context', arguments: {} }));
    assert.match(text, /Personal projects: 1/);
    assert.match(text, /Organizations: Acme \(admin\)/);
    assert.match(text, /Org project: Billing \(Acme, admin\)/);
    assert.match(text, /Role: admin/);
  });

  test('set_active_project rejects an unknown id and keeps the previous scope', async () => {
    const result = await client.callTool({ name: 'set_active_project', arguments: { project_id: '00000000-0000-4000-8000-000000000000' } });
    assert.match(textOf(result), /Project not found or inaccessible/);
    const text = textOf(await client.callTool({ name: 'get_workspace_context', arguments: {} }));
    assert.match(text, /Org project: Billing/);
  });

  test('set_active_project with clear drops the scope', async () => {
    await client.callTool({ name: 'set_active_project', arguments: { clear: true } });
    const text = textOf(await client.callTool({ name: 'get_workspace_context', arguments: {} }));
    assert.match(text, /No project selected/);
  });

  test('generate_handoff posts the project and sources, waits for the job and returns the server markdown', async () => {
    captured.length = 0;
    const target = PROJECTS.projects[1];
    const result = await client.callTool({
      name: 'generate_handoff',
      arguments: { project_id: target.id, sources: ['github'], filters: { github: { branches: ['main'] } } },
    });
    assert.equal(textOf(result), HANDOFF.markdown);
    const post = captured.find((r) => r.method === 'POST' && r.url === '/api/v1/handoffs');
    assert.ok(post, 'handoff POST missing');
    assert.deepEqual(JSON.parse(post.body), { sources: ['github'], filters: { github: { branches: ['main'] } }, project_id: target.id });
    assert.ok(captured.some((r) => r.url === '/api/v1/jobs/job-1'), 'job poll missing');
  });

  test('list_events forwards source, limit and project scope as query params', async () => {
    captured.length = 0;
    const target = PROJECTS.projects[0];
    const text = textOf(await client.callTool({ name: 'list_events', arguments: { source: 'github', limit: 5, project_id: target.id } }));
    assert.match(text, /\[github\/push\]\*\* Push to main/);
    const events = captured.find((r) => r.url.startsWith('/api/v1/events?'));
    assert.ok(events, 'events GET missing');
    const params = new URLSearchParams(events.url.split('?')[1]);
    assert.equal(params.get('source'), 'github');
    assert.equal(params.get('limit'), '5');
    assert.equal(params.get('project_id'), target.id);
  });

  test('an API error surfaces as tool text, not as a protocol error', async () => {
    const result = await client.callTool({ name: 'discord_list_channels', arguments: {} });
    assert.equal(textOf(result), 'Could not list Discord channels: Flow Relay answered 403: Discord is not connected.');
  });

  test('list_work_items forwards status, mine and cursor and prints the next cursor', async () => {
    captured.length = 0;
    const target = PROJECTS.projects[1];
    const text = textOf(await client.callTool({
      name: 'list_work_items',
      arguments: { project_id: target.id, status: ['todo', 'in_progress'], mine: true, cursor: 3 },
    }));
    assert.match(text, /BI-7 \[in_progress\] Move invoices to Paddle \(40%, finish 2026-10-02T17:00, Ada Rossi\)/);
    assert.match(text, /cursor=7/);
    const get = captured.find((r) => r.url.startsWith(`/api/v1/projects/${target.id}/work-items?`));
    assert.ok(get, 'work items GET missing');
    const params = new URLSearchParams(get.url.split('?')[1]);
    assert.equal(params.get('status'), 'todo,in_progress');
    assert.equal(params.get('assignee'), 'me');
    assert.equal(params.get('cursor'), '3');
  });

  test('get_work_item renders dependencies and evidence', async () => {
    const text = textOf(await client.callTool({ name: 'get_work_item', arguments: { ref: 'BI-7', project_id: PROJECTS.projects[1].id } }));
    assert.match(text, /# BI-7 Move invoices to Paddle/);
    assert.match(text, /\*\*Predecessors:\*\* BI-3 \(FS\)/);
    assert.match(text, /\[github\/commit\] BI-7 switch invoice webhook/);
  });

  test('create_work_item maps assign_to_me onto the assignee field', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({
      name: 'create_work_item',
      arguments: { title: 'Refund flow', duration: '3d', assign_to_me: true, project_id: PROJECTS.projects[1].id },
    }));
    assert.match(text, /Created BI-8: Refund flow/);
    const post = captured.find((r) => r.method === 'POST');
    assert.ok(post, 'work item POST missing');
    assert.deepEqual(JSON.parse(post.body), { title: 'Refund flow', duration: '3d', assignee: 'me' });
  });

  test('update_work_item sends percent_complete as percentComplete', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({
      name: 'update_work_item',
      arguments: { ref: 'BI-7', status: 'done', percent_complete: 100, project_id: PROJECTS.projects[1].id },
    }));
    assert.match(text, /Updated BI-7 \[done\] 100%/);
    const patch = captured.find((r) => r.method === 'PATCH');
    assert.ok(patch, 'work item PATCH missing');
    assert.deepEqual(JSON.parse(patch.body), { status: 'done', percentComplete: 100 });
  });

  test('list_my_work names the project of every item', async () => {
    const text = textOf(await client.callTool({ name: 'list_my_work', arguments: {} }));
    assert.match(text, /BI-7 \[in_progress\] Move invoices to Paddle .* – Billing/);
  });

  test('list_suggestions renders proposals with their item keys and ids', async () => {
    const text = textOf(await client.callTool({ name: 'list_suggestions', arguments: { project_id: PROJECTS.projects[1].id } }));
    assert.ok(text.includes('- BI-7: move to in_review – Pull request opened: acme/billing#41 (id 0f3e1d2c-4b5a-4987-8a6b-5c4d3e2f1a09, for you)'), text);
    assert.ok(text.includes('- BI-3 should finish before BI-7 starts – Linked as blocking in Jira (id 1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d)'), text);
  });

  test('link_evidence posts the link with occurred_at as occurredAt', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({
      name: 'link_evidence',
      arguments: { ref: 'BI-7', url: 'https://github.com/acme/billing/pull/41', kind: 'pull_request', occurred_at: '2026-09-28T10:00:00Z', project_id: PROJECTS.projects[1].id },
    }));
    assert.equal(text, 'Linked https://github.com/acme/billing/pull/41 to BI-7.');
    const post = captured.find((r) => r.method === 'POST' && r.url.endsWith('/BI-7/evidence'));
    assert.ok(post, 'evidence POST missing');
    assert.deepEqual(JSON.parse(post.body), { url: 'https://github.com/acme/billing/pull/41', kind: 'pull_request', occurredAt: '2026-09-28T10:00:00Z' });
  });

  test('list_raid renders each entry with its score, due date and item', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'list_raid', arguments: { project_id: PROJECTS.projects[1].id, kind: 'risk', limit: 10 } }));
    assert.ok(text.includes('- R-4 risk [open, score 15 (probability 3 x impact 5), due 2026-10-16, on BI-7]: Payment provider certification may slip – Book the slot now'), text);
    assert.ok(text.includes('R-3 decision [closed]: Use Paddle for invoices'), text);
    const request = captured.find((r) => r.url.includes('/raid'));
    assert.match(request!.url, /kind=risk/);
    assert.match(request!.url, /limit=10/);
  });

  test('get_earned_value formats the figures in the currency of the plan', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'get_earned_value', arguments: { project_id: PROJECTS.projects[1].id, baseline: 1 } }));
    assert.match(text, /Earned value of Billing as of 2026-09-29 against baseline 0/);
    assert.ok(text.includes('Planned cost €48,200.00, actual cost €21,300.00, budget €50,000.00.'), text);
    assert.ok(text.includes('SPI 0.90, CPI 1.01, TCPI 0.99'), text);
    assert.match(captured.find((r) => r.url.includes('/evm'))!.url, /baseline=1/);
  });

  test('get_portfolio lists each project with its verdict, forecast and dependencies', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'get_portfolio', arguments: { organization_id: PORTFOLIO.organizationId } }));
    assert.ok(text.startsWith('Portfolio, 2 projects:'), text);
    assert.ok(
      text.includes('- BI Billing: at risk (set by hand), 62% complete, forecast finish 2026-12-18, target 2026-12-11, 5 working days late, 2 overdue items, 3 open risks, next milestone BI-14 Design freeze on 2026-10-09, program Growth – Waiting on the vendor'),
      text,
    );
    assert.ok(text.includes('- WEB Website: health not computed yet'), text);
    assert.ok(text.includes('- Billing waits for Website (2 links)'), text);
    assert.match(captured.find((r) => r.url.includes('/portfolio'))!.url, /organization_id=4b1f0c6e-2a3d-4e5f-8a9b-0c1d2e3f4a5b/);
  });

  test('get_forecast gives the plan date and the dates that four out of five runs hold', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'get_forecast', arguments: { project_id: PROJECTS.projects[1].id, uncertainty: 'high' } }));
    assert.ok(text.startsWith('Forecast of Billing: 2000 simulated runs with medium uncertainty'), text);
    assert.ok(text.includes('The plan says 2026-12-18. The project is done by 2026-12-22 in half of the runs, by 2027-01-08 in four out of five and by 2027-01-20 in nineteen out of twenty; chance of the target finish 2026-12-11: 18%.'), text);
    assert.ok(text.includes('- BI-14 Design freeze: plan 2026-10-09, likely by 2026-10-16, 31% chance'), text);
    assert.ok(text.includes('- BI-7 Invoice webhook: 92% of runs'), text);
    assert.match(captured.find((r) => r.url.includes('/forecast'))!.url, /uncertainty=high/);
  });

  test('list_automations shows each rule with its sentence and how it ran', async () => {
    const text = textOf(await client.callTool({ name: 'list_automations', arguments: { project_id: PROJECTS.projects[1].id } }));
    assert.ok(text.startsWith('Automation rules of Billing:'), text);
    assert.ok(text.includes('- Close out [on, ran 4 times, last ok]: When an item moves to Done: notify the assignees.'), text);
    assert.ok(text.includes('- Weekly nudge [off, not run yet]: Run every Friday at 08:00: notify the project managers.'), text);
  });

  test('list_templates gives the id apply_template needs', async () => {
    const text = textOf(await client.callTool({ name: 'list_templates', arguments: { project_id: PROJECTS.projects[1].id } }));
    assert.ok(text.includes('- Release checklist (one item with its subtasks, 6 items) id t1 – Steps before a release'), text);
  });

  test('apply_template posts the parent and reports what was added', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'apply_template', arguments: { project_id: PROJECTS.projects[1].id, template_id: 't1', parent: 'BI-7' } }));
    assert.equal(text, 'Added 6 items from the template to Billing.');
    const post = captured.find((r) => r.method === 'POST' && r.url.includes('/templates/t1/apply'))!;
    assert.deepEqual(JSON.parse(post.body), { parent: 'BI-7' });
  });

  test('list_approvals says what each request asks and who decided', async () => {
    const text = textOf(await client.callTool({ name: 'list_approvals', arguments: { project_id: PROJECTS.projects[1].id } }));
    assert.ok(text.includes('- Move the launch by one week [plan change, waiting for a decision, asked by Ada Lovelace]: Change duration of BI-7 "Launch" (id ap1)'), text);
    assert.ok(text.includes('- Save baseline 1 [baseline, rejected, asked by Bob, Cy said: Wait for the review]: Save baseline 1 as "Q3" (id ap2)'), text);
  });

  test('list_approvals asks only for the pending ones when told to', async () => {
    captured.length = 0;
    await client.callTool({ name: 'list_approvals', arguments: { project_id: PROJECTS.projects[1].id, pending_only: true } });
    assert.ok(captured.some((r) => r.url.endsWith('/approvals?status=pending')));
  });

  test('request_change posts the item and only the changes that were given', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'request_change', arguments: { project_id: PROJECTS.projects[1].id, ref: 'BI-7', title: 'Move the launch', duration: '6d', deadline: null } }));
    assert.equal(text, 'Change request sent to the approvers of Billing: "Move the launch". Nothing changes in the plan until someone else approves it.');
    const post = captured.find((r) => r.method === 'POST' && r.url.endsWith('/approvals'))!;
    assert.deepEqual(JSON.parse(post.body), { item: 'BI-7', title: 'Move the launch', changes: { duration: '6d', deadline: null } });
  });

  test('request_change refuses to send an empty request', async () => {
    captured.length = 0;
    const result = await client.callTool({ name: 'request_change', arguments: { project_id: PROJECTS.projects[1].id, ref: 'BI-7', title: 'Nothing' } });
    const text = textOf(result);
    assert.equal(result.isError, true);
    assert.equal(text, 'Give at least one change to ask for.');
    assert.ok(!captured.some((r) => r.method === 'POST'));
  });

  test('resolve_suggestion posts the action and reports the outcome', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'resolve_suggestion', arguments: { project_id: PROJECTS.projects[1].id, suggestion_id: SUGGESTIONS[0].id, action: 'accept' } }));
    assert.equal(text, `Suggestion ${SUGGESTIONS[0].id} accepted in Billing.`);
    const post = captured.find((r) => r.method === 'POST' && r.url.endsWith(`/suggestions/${SUGGESTIONS[0].id}`))!;
    assert.deepEqual(JSON.parse(post.body), { action: 'accept' });
  });

  test('create_raid_entry maps due_on to dueOn and reports the number', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'create_raid_entry', arguments: { project_id: PROJECTS.projects[1].id, kind: 'risk', title: 'Vendor may slip', probability: 3, impact: 4, due_on: '2026-10-30' } }));
    assert.equal(text, 'Added risk #5 to the register of Billing: Vendor may slip');
    const post = captured.find((r) => r.method === 'POST' && r.url.endsWith('/raid'))!;
    assert.deepEqual(JSON.parse(post.body), { kind: 'risk', title: 'Vendor may slip', probability: 3, impact: 4, dueOn: '2026-10-30' });
  });

  test('delete_work_item sends DELETE and says it can be restored', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'delete_work_item', arguments: { project_id: PROJECTS.projects[1].id, ref: 'BI-9' } }));
    assert.equal(text, 'Deleted BI-9 from Billing. A project manager can restore it from the change history.');
    assert.ok(captured.some((r) => r.method === 'DELETE' && r.url.endsWith('/work-items/BI-9')));
  });

  test('decide_approval patches the decision and the note', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'decide_approval', arguments: { project_id: PROJECTS.projects[1].id, approval_id: 'ap1', decision: 'approve', note: 'Fine' } }));
    assert.equal(text, 'Change request ap1 in Billing is now approved.');
    const patch = captured.find((r) => r.method === 'PATCH' && r.url.endsWith('/approvals/ap1'))!;
    assert.deepEqual(JSON.parse(patch.body), { decision: 'approve', note: 'Fine' });
  });

  test('plan_whatif posts the question and says nothing was changed', async () => {
    captured.length = 0;
    const text = textOf(await client.callTool({ name: 'plan_whatif', arguments: { project_id: PROJECTS.projects[1].id, question: 'What if the payment integration takes three weeks longer?' } }));
    assert.ok(text.includes('Changes tried:\n- Set BI-7 to 3w'), text);
    assert.ok(text.includes('The project would finish 2027-01-08 instead of 2026-12-18 (+15 working days); 4 items move, 1 become critical and 0 stop being critical.'), text);
    assert.ok(text.endsWith('Nothing was saved or changed in the plan.'), text);
    const post = captured.find((r) => r.method === 'POST' && r.url.includes('/whatif'))!;
    assert.deepEqual(JSON.parse(post.body), { question: 'What if the payment integration takes three weeks longer?' });
  });

  test('list_projects names the organization of each organization project', async () => {
    const text = textOf(await client.callTool({ name: 'list_projects', arguments: {} }));
    assert.match(text, /organization_id=/);
  });

  test('generate_plan_review runs the job and returns its Markdown', async () => {
    const text = textOf(await client.callTool({ name: 'generate_plan_review', arguments: { project_id: PROJECTS.projects[1].id } }));
    assert.equal(text, '# Billing plan review\n\nTwo items are behind.\n');
  });

  test('an invalid argument is rejected by the input schema before any HTTP call', async () => {
    captured.length = 0;
    const result = await client.callTool({ name: 'list_events', arguments: { source: 'not_a_source' } });
    assert.equal(result.isError, true);
    assert.equal(captured.length, 0);
  });
});

describe('project scope', () => {
  const unknown = '00000000-0000-4000-8000-000000000000';

  test('a project the key cannot open is an error, never a silent account-wide answer', async () => {
    for (const name of ['list_handoffs', 'list_events', 'list_integrations', 'list_work_items']) {
      captured.length = 0;
      const result = await client.callTool({ name, arguments: { project_id: unknown } });
      assert.equal(result.isError, true, name);
      assert.match(textOf(result), /was not found or is not accessible/, name);
      assert.deepEqual([...new Set(captured.map((r) => r.url))], ['/api/v1/projects'], name);
    }
  });

  test('an inaccessible explicit project leaves the active one in place', async () => {
    await client.callTool({ name: 'set_active_project', arguments: { project_id: PROJECTS.projects[1].id } });
    await client.callTool({ name: 'list_events', arguments: { project_id: unknown } });
    const text = textOf(await client.callTool({ name: 'get_workspace_context', arguments: {} }));
    assert.match(text, /Org project: Billing/);
    await client.callTool({ name: 'set_active_project', arguments: { clear: true } });
  });
});

describe('project API keys', () => {
  async function withKey(key: string, run: (keyed: Client) => Promise<void>, projectId: string | null = null) {
    const server = createFlowRelayServer(new FlowRelayAPI(key, baseUrl), projectId);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const keyed = new Client({ name: 'keyed', version: '0.0.0' });
    await keyed.connect(clientTransport);
    captured.length = 0;
    try {
      await run(keyed);
    } finally {
      await keyed.close();
    }
  }

  test('the only project is used without set_active_project', async () => {
    await withKey(PROJECT_KEY, async (keyed) => {
      const result = await keyed.callTool({ name: 'generate_handoff', arguments: {} });
      assert.equal(textOf(result), HANDOFF.markdown);
      const post = captured.find((r) => r.method === 'POST' && r.url === '/api/v1/handoffs');
      assert.equal(JSON.parse(post!.body).project_id, PROJECTS.projects[1].id);
      assert.equal(captured.filter((r) => r.url === '/api/v1/projects').length, 1);
      assert.match(textOf(await keyed.callTool({ name: 'get_workspace_context', arguments: {} })), /Org project: Billing/);
      assert.match(textOf(await keyed.callTool({ name: 'list_projects', arguments: {} })), /\[active\]/);
    });
  });

  test('several projects are read once when no project is chosen', async () => {
    await withKey(API_KEY, async (keyed) => {
      await keyed.callTool({ name: 'list_events', arguments: {} });
      await keyed.callTool({ name: 'list_events', arguments: {} });
      assert.equal(captured.filter((r) => r.url === '/api/v1/projects').length, 1);
      assert.ok(captured.filter((r) => r.url.startsWith('/api/v1/events')).every((r) => !r.url.includes('project_id')));
    });
  });

  test('a configured project outside the key is reported instead of being replaced silently', async () => {
    await withKey(PROJECT_KEY, async (keyed) => {
      const result = await keyed.callTool({ name: 'generate_handoff', arguments: {} });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /no longer accessible/);
      assert.ok(!captured.some((r) => r.method === 'POST'));
    }, PROJECTS.projects[0].id);
  });

  test('a legacy key surfaces the server sentence unchanged', async () => {
    await withKey(LEGACY_KEY, async (keyed) => {
      const result = await keyed.callTool({ name: 'list_projects', arguments: {} });
      assert.equal(result.isError, true);
      assert.equal(textOf(result), `Could not list projects: ${LEGACY_SENTENCE}`);
    });
  });

  test('account-level tools surface the refusal of a project key', async () => {
    await withKey(PROJECT_KEY, async (keyed) => {
      const portfolio = await keyed.callTool({ name: 'get_portfolio', arguments: { organization_id: PORTFOLIO.organizationId } });
      assert.equal(portfolio.isError, true);
      assert.equal(textOf(portfolio), `Could not read the portfolio: ${ACCOUNT_LEVEL_SENTENCE}`);
      const untracked = await keyed.callTool({ name: 'list_untracked_resources', arguments: {} });
      assert.equal(untracked.isError, true);
      assert.equal(textOf(untracked), `Failed to list untracked resources: ${ACCOUNT_LEVEL_SENTENCE}`);
    });
  });

  test('set_active_project with a project outside the key surfaces the server sentence', async () => {
    await withKey(PROJECT_KEY, async (keyed) => {
      const result = await keyed.callTool({ name: 'set_active_project', arguments: { project_id: PROJECTS.projects[0].id } });
      assert.equal(result.isError, true);
      assert.equal(textOf(result), `Could not set active project: ${OTHER_PROJECT_SENTENCE}`);
    });
  });
});

describe('job polling', () => {
  const api = () => new FlowRelayAPI(API_KEY, baseUrl);

  test('a cancelled job ends the wait and its resource says so', async () => {
    const { job } = await api().waitForJob('job-cancelled');
    assert.equal(job.status, 'cancelled');
    const page = await client.readResource({ uri: 'flowrelay://jobs/job-cancelled' });
    assert.match(String((page.contents[0] as { text?: string }).text), /cancelled/i);
  });

  test('a rate-limited poll is retried instead of losing the generation', async () => {
    busyPolls = 0;
    const { job } = await api().waitForJob('job-busy', { intervalMs: 5 });
    assert.equal(job.status, 'completed');
    assert.equal(busyPolls, 2);
  });

  test('a missing job fails at once', async () => {
    await assert.rejects(api().waitForJob('job-missing', { intervalMs: 5 }), /404/);
  });

  test('a base URL with spaces or trailing slashes still reaches the API', async () => {
    const context = await new FlowRelayAPI(API_KEY, ` ${baseUrl}// `).listProjects();
    assert.equal(context.projects.length, 2);
  });
});

describe('protocol negotiation', () => {
  test('a client that probes the 2026-07-28 protocol connects and lists the tools', async () => {
    const server = createFlowRelayServer(new FlowRelayAPI(API_KEY, baseUrl), null);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const modern = new Client({ name: 'modern', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await modern.connect(clientTransport);
    const listed = await modern.listTools();
    assert.equal(listed.tools.length, 40);
    assert.ok(listed.tools.every((t) => typeof t.title === 'string' && t.title.length > 0), 'every tool has a title');
    await modern.close();
  });

  test('the data tools declare an output schema and return structured content', async () => {
    const listed = await client.listTools();
    const withSchema = listed.tools.filter((t) => t.outputSchema).map((t) => t.name).sort();
    assert.deepEqual(withSchema, [
      'ask_project', 'get_earned_value', 'get_forecast', 'get_portfolio', 'get_work_item',
      'list_handoffs', 'list_insights', 'list_projects', 'list_raid', 'list_work_items',
    ]);
    const result = await client.callTool({ name: 'list_projects', arguments: {} });
    const data = result.structuredContent as { projects: Array<{ id: string; scope: string }> };
    assert.equal(data.projects.length, 2);
    assert.equal(data.projects[0].scope, 'personal');
  });
});

describe('interactive views', () => {
  test('six ui:// views are served as MCP Apps and the data tools point at them', async () => {
    const { resources } = await client.listResources();
    const views = resources.filter((r) => r.uri.startsWith('ui://flowrelay/'));
    assert.equal(views.length, 6);
    assert.ok(views.every((v) => v.mimeType === 'text/html;profile=mcp-app'));
    const page = await client.readResource({ uri: 'ui://flowrelay/forecast' });
    assert.match(String((page.contents[0] as { text?: string }).text), /fr-view/);
    const { tools } = await client.listTools();
    const raid = tools.find((t) => t.name === 'list_raid');
    assert.equal((raid?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri, 'ui://flowrelay/raid');
  });

  test('wait false returns a job link instead of waiting', async () => {
    const result = await client.callTool({ name: 'generate_handoff', arguments: { project_id: PROJECTS.projects[1].id, wait: false } });
    assert.match(String((result.content as Array<{ text?: string }>)[0].text), /flowrelay:\/\/jobs\//);
  });
});

describe('a connection lists only what its access allows', () => {
  const FULL = ['mcp:read', 'mcp:write', 'mcp:ai'];
  const ACCOUNT_LEVEL = ['get_portfolio', 'list_untracked_resources'];
  const AI = [
    'ask_project', 'generate_architecture_insight', 'generate_correlation_insight', 'generate_handoff',
    'generate_onboarding_brief', 'generate_plan_review', 'generate_release_notes', 'plan_whatif',
  ];
  const CHANGES = [
    'apply_template', 'create_raid_entry', 'create_work_item', 'decide_approval', 'delete_work_item',
    'discord_send_message', 'link_evidence', 'request_change', 'resolve_suggestion', 'update_work_item',
  ];
  const AI_PROMPTS = ['handoff_for_branch', 'onboard_me'];

  async function withAccess(access: ToolAccess, run: (limited: Client) => Promise<void>) {
    const server = createFlowRelayServer(new FlowRelayAPI(PROJECT_KEY, baseUrl), null);
    limitTools(server, access);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const limited = new Client({ name: 'limited', version: '0.0.0' });
    await limited.connect(clientTransport);
    try {
      await run(limited);
    } finally {
      await limited.close();
    }
  }

  async function collectStderr<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
    const lines: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { lines.push(args.join(' ')); };
    try {
      return { result: await run(), lines };
    } finally {
      console.error = original;
    }
  }

  const CASES: Array<{ label: string; access: ToolAccess; count: number; absent: string[]; absentPrompts: string[] }> = [
    { label: 'OAuth with every scope', access: { projectBound: false, scopes: FULL }, count: 40, absent: [], absentPrompts: [] },
    { label: 'project key, full access', access: { projectBound: true, scopes: FULL }, count: 38, absent: ACCOUNT_LEVEL, absentPrompts: [] },
    { label: 'project key without AI', access: { projectBound: true, scopes: ['mcp:read', 'mcp:write'] }, count: 30, absent: [...ACCOUNT_LEVEL, ...AI], absentPrompts: AI_PROMPTS },
    { label: 'project key, read only', access: { projectBound: true, scopes: ['mcp:read'] }, count: 20, absent: [...ACCOUNT_LEVEL, ...AI, ...CHANGES], absentPrompts: AI_PROMPTS },
  ];

  for (const { label, access, count, absent, absentPrompts } of CASES) {
    test(`${label}: ${count} tools`, async () => {
      const all = (await client.listTools()).tools.map((t) => t.name);
      const allPrompts = (await client.listPrompts()).prompts.map((p) => p.name);
      await withAccess(access, async (limited) => {
        const listed = (await limited.listTools()).tools.map((t) => t.name);
        assert.equal(listed.length, count);
        assert.deepEqual(all.filter((name) => !listed.includes(name)).sort(), [...absent].sort());
        const prompts = (await limited.listPrompts()).prompts.map((p) => p.name);
        assert.deepEqual(allPrompts.filter((name) => !prompts.includes(name)).sort(), absentPrompts);
        assert.equal((await limited.listResourceTemplates()).resourceTemplates.length, 2);
      });
    });
  }

  test('a tool or prompt that is left out is refused when called, before any request', async () => {
    await withAccess({ projectBound: true, scopes: ['mcp:read'] }, async (limited) => {
      captured.length = 0;
      await assert.rejects(limited.callTool({ name: 'get_portfolio', arguments: { organization_id: PORTFOLIO.organizationId } }), /get_portfolio/);
      await assert.rejects(limited.callTool({ name: 'generate_handoff', arguments: {} }), /generate_handoff/);
      await assert.rejects(limited.getPrompt({ name: 'handoff_for_branch', arguments: { branch: 'main' } }), /handoff_for_branch/);
      assert.deepEqual(captured, []);
    });
  });

  test('a connection without the read scope lists no tool that reads', async () => {
    await withAccess({ projectBound: false, scopes: ['mcp:ai'] }, async (limited) => {
      assert.deepEqual((await limited.listTools()).tools, []);
    });
  });

  test('the access of the key comes from /projects', async () => {
    const { result, lines } = await collectStderr(() => readAccess(new FlowRelayAPI(READ_KEY, baseUrl)));
    assert.deepEqual(result, { projectBound: true, scopes: ['mcp:read'] });
    assert.deepEqual(lines, []);
  });

  test('a refused, a slow and an older /projects all fall back to a full-access project key and say so in one line', async () => {
    const cases: Array<[string, RegExp]> = [
      [LEGACY_KEY, /no longer supported/],
      [SLOW_KEY, /did not answer/],
      [API_KEY, /did not say what this API key can do/],
    ];
    for (const [key, reason] of cases) {
      const { result, lines } = await collectStderr(() => readAccess(new FlowRelayAPI(key, baseUrl), key === SLOW_KEY ? 50 : undefined));
      assert.deepEqual(result, { projectBound: true, scopes: FULL }, key);
      assert.equal(lines.length, 1, key);
      assert.match(lines[0], reason);
      assert.doesNotMatch(lines[0], /\n/);
      assert.ok(!lines[0].includes(key), 'the key is never printed');
    }
  });

  test('the command itself starts with the tools of its key, also when the check fails', async () => {
    for (const [key, count] of [[READ_KEY, 20], [LEGACY_KEY, 38]] as const) {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))],
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { FLOWRELAY_API_KEY: key, FLOWRELAY_BASE_URL: baseUrl },
        stderr: 'pipe',
      });
      let stderr = '';
      transport.stderr?.on('data', (chunk) => { stderr += String(chunk); });
      const spawned = new Client({ name: 'stdio', version: '0.0.0' });
      await spawned.connect(transport);
      try {
        assert.equal((await spawned.listTools()).tools.length, count);
        assert.equal(stderr.includes('Could not check'), key === LEGACY_KEY);
        assert.ok(!stderr.includes(key), 'the key is never printed');
      } finally {
        await spawned.close();
      }
    }
  });
});
