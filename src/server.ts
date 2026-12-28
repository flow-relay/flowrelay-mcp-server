/**
 * @license
 * Flow Relay MCP Server
 * Copyright (c) 2026 Adriano Sorbello (atrisorb) <https://github.com/atrisorb>
 * Licensed under GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)
 */

import { McpServer, ResourceTemplate, SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ACTIVE_PROJECT_LOST, OUTPUT_SCHEMAS, PROJECT_REQUIRED, appMetaFor, fenceUntrusted, jobFailureReason, jobStartedText, jobStateText, projectNotFoundText, recordApi, registerAppViews, structured, trackHandles } from './catalog.js';
import { APP_HTML } from './apps.generated.js';
import { FlowRelayAPI, FlowRelayApiError, TenantProject, HandoffResult, InsightResult, SourceFilter, WorkItemSummary, WorkItemDetail, MyWorkEntry, WorkSuggestion, EarnedValueResult, RaidEntry, PortfolioResult, ForecastResult, WhatIfResult, AskResult, AutomationSummary, TemplateSummary, ApprovalSummary } from './api.js';
import { createRequire } from 'node:module';

export const MODERN_PROTOCOL_VERSION = '2026-07-28';

export const PKG_VERSION: string = createRequire(import.meta.url)('../package.json').version;

// Canonical source vocabulary.
const SOURCES = [
  'github',
  'slack',
  'discord',
  'linear',
  'notion',
  'confluence',
  'jira',
  'gitlab',
  'bitbucket',
  'azure_devops',
  'figma',
  'microsoft_outlook',
  'microsoft_teams',
  'sentry',
  'datadog',
  'pagerduty',
  'asana',
  'gmail',
  'buildkite',
  'circleci',
  'vercel',
  'incident_io',
  'netlify',
  'render',
  'railway',
  'cloudflare_pages',
  'clickup',
  'monday_com',
  'shortcut',
  'intercom',
  'zendesk',
  'snyk',
  'fireflies',
  'zoom',
  'grafana',
  'google_calendar',
  'google_drive',
  'launchdarkly',
  'hcp_terraform',
  'sonarqube',
  'miro',
  'new_relic',
  'jira_service_management',
  'posthog',
  'hubspot',
  'salesforce',
  'heroku',
  'alertmanager',
  'pulumi',
  'google_meet',
  'microsoft_teams_meetings',
  'fathom',
] as const;

const SourceEnum = z.enum(SOURCES);

const SourceFilterSchema = z.object({
  projects: z.array(z.string()).optional().describe('Resource ids from list_filter_options[source].projects (repos, channels, boards). Use the exact id, not the display label.'),
  eventTypes: z.array(z.string()).optional().describe('Event-type values from list_filter_options (e.g. "push", "issue_created"). Case-sensitive; provider-driven. A value that does not exist matches no events (it is not rejected).'),
  branches: z.array(z.string()).optional().describe('Git branch names (e.g. "main", "develop") – git sources only (github, gitlab, bitbucket, azure_devops). Using this on a non-git source is a 400.'),
  priorities: z.array(z.string()).optional().describe('Priority values from list_filter_options (e.g. "high", "urgent") – github (security alerts only), jira, jira_service_management, linear, sentry, pagerduty, incident_io, clickup, zendesk, snyk, grafana, alertmanager, new_relic, hubspot, salesforce only. Using this on another source is a 400; unrecognized values simply match no events.'),
});

const FiltersSchema = z.record(z.string(), SourceFilterSchema)
  .optional()
  .describe('Per-source advanced filters, AND-combined across dimensions. Keys MUST be source ids (an unknown source id is rejected with 400). The dimension VALUES are matched leniently – call list_filter_options first to get the real selectable values for the project rather than guessing.');

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const MUTATING = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const SESSION_STATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const WRITE_IDEMPOTENT = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true };

const DESTRUCTIVE_ONCE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

export function normalizeProjectId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function formatProjectScope(project: TenantProject | null) {
  if (!project) return 'No project selected (required for handoffs & insights)';
  if (project.project_type === 'personal') {
    return `Personal project: ${project.name}`;
  }

  const role = project.access_role === 'admin'
    ? 'admin'
    : project.access_role === 'member'
      ? 'member'
      : 'owner';

  return `Org project: ${project.name} (${project.organization_name ?? 'Unknown org'}, ${role})`;
}

function workItemLine(item: WorkItemSummary | MyWorkEntry): string {
  const facts = [`${item.percentComplete}%`];
  if (item.finish) facts.push(`finish ${item.finish}`);
  if (item.deadline) facts.push(`deadline ${item.deadline}`);
  if ('assignees' in item && item.assignees.length > 0) facts.push(item.assignees.map((a) => a.name).join(', '));
  return `- ${item.key} [${item.status}${item.blocked ? ', blocked' : ''}] ${item.title} (${facts.join(', ')})`;
}

function workItemDetail(item: WorkItemDetail, timezone: string): string {
  const links = (list: WorkItemDetail['predecessors']) =>
    list.map((l) => `${l.key ?? 'unknown'} (${l.type.toUpperCase()})`).join(', ');
  const deadline = item.deadline ? ` · **Deadline:** ${item.deadline}` : '';
  const lines = [
    `# ${item.key} ${item.title}`,
    `**Status:** ${item.status}${item.blocked ? ' (blocked)' : ''} · **Progress:** ${item.percentComplete}% · **Kind:** ${item.kind}`,
    `**Start:** ${item.start ?? 'not scheduled'} · **Finish:** ${item.finish ?? 'not scheduled'}${deadline} (${timezone})`,
    `**Assignees:** ${item.assignees.map((a) => a.name).join(', ') || 'none'}`,
  ];
  if (item.predecessors.length > 0) lines.push(`**Predecessors:** ${links(item.predecessors)}`);
  if (item.successors.length > 0) lines.push(`**Successors:** ${links(item.successors)}`);
  lines.push(`**Comments:** ${item.commentCount} · **Link:** ${item.url}`);
  if (item.description) lines.push('', item.description);
  if (item.evidence.length > 0) {
    lines.push(
      '',
      '## Evidence',
      ...item.evidence.map((e) => `- [${e.source}/${e.kind}] ${e.title ?? 'Untitled'} (${e.occurredAt.slice(0, 10)})${e.url ? ` ${e.url}` : ''}`),
    );
  }
  return lines.join('\n');
}

function suggestionLine(s: WorkSuggestion): string {
  const text = (value: unknown, fallback: string) => (typeof value === 'string' && value.length > 0 ? value : fallback);
  const p = s.payload;
  const summary = {
    status_change: () => `${s.item ?? 'An item'}: move to ${text(p.to, 'a new status')}`,
    create_item: () => `New item: ${text(p.title, 'Untitled')}`,
    dependency: () => `${text(p.predecessor, 'An item')} should finish before ${text(p.successor, 'another item')} starts`,
    evidence: () => `${s.item ?? 'An item'}: "${text(p.title, 'Untitled')}" from ${text(p.source, 'activity')} as evidence`,
  }[s.type]();
  const reason = typeof p.reason === 'string' && p.reason.length > 0 ? ` – ${p.reason}` : '';
  return `- ${summary}${reason} (id ${s.id}${s.forYou ? ', for you' : ''})`;
}

function moneyText(cents: number | null, currency: string): string {
  return cents === null ? 'n/a' : new Intl.NumberFormat('en', { style: 'currency', currency }).format(cents / 100);
}

function earnedValueText(name: string, r: EarnedValueResult): string {
  const e = r.earnedValue;
  const m = (v: number | null) => moneyText(v, r.currency);
  const index = (v: number | null) => (v === null ? 'n/a' : v.toFixed(2));
  return [
    `Earned value of ${name} as of ${r.statusDate}${r.baseline === null ? ' (no baseline with costs yet)' : ` against baseline ${r.baseline}`}. Actual cost comes from ${r.actualsFrom === 'timesheets' ? 'logged hours' : 'progress'}.`,
    `Planned cost ${m(r.plannedCostCents)}, actual cost ${m(r.actualCostCents)}${r.budgetCents === null ? '' : `, budget ${m(r.budgetCents)}`}.`,
    `Budget at completion ${m(e.budgetAtCompletionCents)}, planned value ${m(e.plannedValueCents)}, earned value ${m(e.earnedValueCents)}.`,
    `Schedule variance ${m(e.scheduleVarianceCents)}, cost variance ${m(e.costVarianceCents)}, SPI ${index(e.spi)}, CPI ${index(e.cpi)}, TCPI ${index(e.tcpi)}.`,
    `Estimate at completion: ${m(e.estimateAtCompletionCents.cpi)} at the current cost efficiency, ${m(e.estimateAtCompletionCents.budgetRate)} at the budgeted rate, ${m(e.estimateAtCompletionCents.cpiSpi)} at cost and schedule efficiency. Estimate to complete ${m(e.estimateToCompleteCents)}, variance at completion ${m(e.varianceAtCompletionCents)}.`,
  ].join('\n');
}

function forecastText(name: string, f: ForecastResult): string {
  const date = (v: string | null) => (v ? v.slice(0, 10) : 'n/a');
  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 100)}%`);
  if (f.mode === 'throughput') {
    if (!f.available) return `No throughput forecast for ${name}: it needs at least 4 weeks of history with something finished (${f.weeksOfHistory} so far, ${f.backlog} open items).`;
    return [
      `Throughput forecast of ${name}: ${f.backlog} open items at the pace of the last ${f.weeksOfHistory} weeks (${f.iterations} simulated runs).`,
      `Done by ${date(f.p50)} (${f.weeks!.p50} weeks) in half of the runs, by ${date(f.p80)} (${f.weeks!.p80} weeks) in four out of five and by ${date(f.p95)} (${f.weeks!.p95} weeks) in nineteen out of twenty${f.chance === null ? '' : `; chance of the target finish ${pct(f.chance)}`}.`,
      ...(f.capped ? ['Some runs did not finish within ten years: the pace is too low for the backlog.'] : []),
    ].join('\n');
  }
  return [
    `Forecast of ${name}: ${f.iterations} simulated runs with ${f.uncertainty} uncertainty on the durations.`,
    `The plan says ${date(f.project.plan)}. The project is done by ${date(f.project.p50)} in half of the runs, by ${date(f.project.p80)} in four out of five and by ${date(f.project.p95)} in nineteen out of twenty${f.project.target ? `; chance of the target finish ${date(f.project.target)}: ${pct(f.project.chance)}` : ''}.`,
    ...(f.milestones.length > 0 ? ['Milestones (plan, likely by, chance on its date):', ...f.milestones.map((m) => `- ${m.ref} ${m.title}: plan ${date(m.plan)}, likely by ${date(m.p80)}, ${pct(m.chance)} chance${m.deadline ? ` of the deadline ${date(m.deadline)}` : ''}`)] : []),
    ...(f.critical.length > 0 ? ['Most often on the critical path:', ...f.critical.map((c) => `- ${c.ref} ${c.title}: ${Math.round(c.index * 100)}% of runs`)] : []),
  ].join('\n');
}

function whatIfText(r: WhatIfResult): string {
  const date = (v: string | null) => (v ? v.slice(0, 10) : 'n/a');
  const lines = [r.explanation || 'What-if result.'];
  if (r.changes.length === 0) lines.push('No change in the plan could express this question, so nothing was compared.');
  else lines.push('Changes tried:', ...r.changes.map((c) => `- ${c}`));
  if (r.left_out.length > 0) lines.push(`Left out: ${r.left_out.join('; ')}.`);
  if (r.comparison) {
    const c = r.comparison;
    const d = c.projectFinish.deltaWorkingDays;
    lines.push(`The project would finish ${date(c.projectFinish.scenario)} instead of ${date(c.projectFinish.now)} (${d === null ? 'n/a' : d === 0 ? 'no change' : `${d > 0 ? '+' : ''}${d} working days`}); ${c.moved} items move, ${c.criticalBecame} become critical and ${c.criticalLeft} stop being critical.`);
    lines.push(...c.milestones.map((m) => `- ${m.ref} ${m.title}: ${date(m.now)} to ${date(m.scenario)}${m.deltaWorkingDays === null || m.deltaWorkingDays === 0 ? '' : ` (${m.deltaWorkingDays > 0 ? '+' : ''}${m.deltaWorkingDays} working days)`}`));
  }
  if (r.errors.length > 0) lines.push(`Could not compare: ${r.errors.join('; ')}.`);
  lines.push('Nothing was saved or changed in the plan.');
  return lines.join('\n');
}
function askText(r: AskResult): string {
  const lines = [r.answer.trim() || 'The project did not produce an answer.'];
  if (r.citations.length > 0) {
    lines.push('', 'Sources:');
    for (const c of r.citations) {
      const label = c.title?.trim() || c.ref;
      const where = c.source ? `[${c.source}] ` : '';
      const when = c.created_at ? ` ${c.created_at.slice(0, 10)}` : '';
      lines.push(`- ${where}${label}${when}${c.url ? ` ${c.url}` : ''}`);
    }
  }
  lines.push('', `Tier: ${r.tier}. Thread: ${r.thread_id}.`);
  return lines.join('\n');
}
function portfolioText(r: PortfolioResult): string {
  if (r.projects.length === 0) return 'No project in this portfolio that you can open.';
  const programs = new Map(r.programs.map((p) => [p.id, p.name]));
  const names = new Map(r.projects.map((p) => [p.id, p.name]));
  const verdict = { green: 'on track', amber: 'at risk', red: 'off track' } as const;
  const lines = r.projects.map((p) => {
    const h = p.health;
    const slip = h?.slipWorkingDays ?? null;
    const parts = [
      h ? `${verdict[h.verdict]}${h.overridden ? ' (set by hand)' : ''}` : 'health not computed yet',
      p.percentComplete === null ? null : `${Math.round(p.percentComplete)}% complete`,
      p.scheduledFinish ? `forecast finish ${p.scheduledFinish.slice(0, 10)}` : null,
      p.targetFinish ? `target ${p.targetFinish.slice(0, 10)}` : null,
      slip === null ? null : slip > 0 ? `${slip} working days late` : slip < 0 ? `${-slip} working days ahead` : 'on schedule',
      h?.overdueItems ? `${h.overdueItems} overdue items` : null,
      p.openRisks > 0 ? `${p.openRisks} open risks` : null,
      p.nextMilestone ? `next milestone ${p.nextMilestone.ref} ${p.nextMilestone.title} on ${p.nextMilestone.finish.slice(0, 10)}` : null,
      p.programId ? `program ${programs.get(p.programId) ?? 'unknown'}` : null,
    ].filter((part): part is string => part !== null);
    return `- ${p.key} ${p.name}: ${parts.join(', ')}${h?.comment ? ` – ${h.comment}` : ''}`;
  });
  const waits = r.dependencies.map((d) => `- ${names.get(d.to) ?? 'A project'} waits for ${names.get(d.from) ?? 'another project'} (${d.count} ${d.count === 1 ? 'link' : 'links'})`);
  return [`Portfolio, ${r.projects.length} ${r.projects.length === 1 ? 'project' : 'projects'}:`, ...lines, ...(waits.length > 0 ? ['', 'Dependencies between projects:', ...waits] : [])].join('\n');
}
function automationLine(a: AutomationSummary): string {
  const ran = a.runCount === 0 ? 'not run yet' : `ran ${a.runCount} time${a.runCount === 1 ? '' : 's'}, last ${a.lastStatus ?? 'ok'}`;
  return `- ${a.name} [${a.enabled ? 'on' : 'off'}, ${ran}]: ${a.summary}`;
}
function templateLine(t: TemplateSummary): string {
  return `- ${t.name} (${t.kind === 'project' ? 'whole plan' : 'one item with its subtasks'}, ${t.itemCount} item${t.itemCount === 1 ? '' : 's'}) id ${t.id}${t.description ? ` – ${t.description}` : ''}`;
}
function approvalLine(a: ApprovalSummary): string {
  const state = a.status === 'pending' ? 'waiting for a decision' : a.status === 'failed' ? 'approved but not applied' : a.status;
  const by = a.requestedBy ? `, asked by ${a.requestedBy}` : '';
  const said = a.decidedBy ? `, ${a.decidedBy}${a.decisionNote ? ` said: ${a.decisionNote}` : ''}` : '';
  return `- ${a.title} [${a.kind === 'scope' ? 'plan change' : 'baseline'}, ${state}${by}${said}]: ${a.summary.join('; ')} (id ${a.id})`;
}
function raidLine(e: RaidEntry): string {
  const score = e.score === null ? '' : `, score ${e.score} (probability ${e.probability} x impact ${e.impact})`;
  const due = e.dueOn ? `, due ${e.dueOn}` : '';
  const item = e.item ? `, on ${e.item}` : '';
  const response = e.response ? ` – ${e.response}` : '';
  return `- R-${e.number} ${e.type} [${e.status}${score}${due}${item}]: ${e.title}${response}`;
}

export function createFlowRelayServer(rawApi: FlowRelayAPI, initialProjectId: string | null): McpServer {
  const api = recordApi(rawApi);
  let activeProjectId = initialProjectId;
  let severalProjects = false;

  const server = new McpServer(
    {
      name: 'flowrelay',
      version: PKG_VERSION,
      websiteUrl: 'https://www.flowrelay.it',
      icons: [
        { src: `https://www.flowrelay.it/flow-relay.svg?v=${PKG_VERSION}`, mimeType: 'image/svg+xml', sizes: ['any'], theme: 'light' },
        { src: `https://www.flowrelay.it/flow-relay-dark-theme.svg?v=${PKG_VERSION}`, mimeType: 'image/svg+xml', sizes: ['any'], theme: 'dark' },
        { src: `https://www.flowrelay.it/icon.png?v=${PKG_VERSION}`, mimeType: 'image/png', sizes: ['1024x1024'] },
      ],
    },
    {
      supportedProtocolVersions: [MODERN_PROTOCOL_VERSION, ...SUPPORTED_PROTOCOL_VERSIONS],
      instructions: [
        'Flow Relay captures your team\'s work context from connected integrations (GitHub, Slack, Jira, Linear and more) and synthesizes it into two kinds of artifact:',
        '- A HANDOFF: a snapshot of recent activity, decisions, open questions and next steps for a project – used to hand work off or catch up.',
        '- An INSIGHT, in five kinds: CORRELATION (links related events across different sources), ONBOARDING BRIEF (a getting-started guide for someone new to the project), ARCHITECTURE (trade-offs, risks and patterns inferred from the code), RELEASE NOTES (what changed in the code, for a release or a pull request) and PLAN REVIEW (a status report on the project plan).',
        '',
        'Typical flow:',
        '1. Know the project. An API key belongs to one project and that project is used automatically whenever project_id is optional. An OAuth connection can reach every project of the user: call list_projects to see them.',
        '2. When several projects are accessible, call set_active_project once so later tools can omit project_id, or pass project_id each time. A tool that requires project_id takes it from list_projects. Every id you ever pass (project, handoff, insight, Discord channel) comes from a list_* tool – never invent one.',
        '3. Before generating with filters, call list_filter_options to get the real selectable values for that project.',
        '4. Call a generate_* tool. These run the AI synchronously here: the tool waits for completion (tens of seconds) and returns the finished artifact as Markdown, so you do not poll. With wait set to false it returns a job id at once: read flowrelay://jobs/{job_id} until it shows the finished artifact.',
        '',
        'Generation: do not regenerate an artifact you can retrieve with list_handoffs / list_insights, and confirm intent before generating repeatedly (architecture is the deepest run, handoff the fastest).',
        '',
        'Work items: a project plan holds tasks and milestones addressed by keys such as FR-12. list_my_work shows what is assigned to the caller, list_work_items and get_work_item read a plan, create_work_item and update_work_item change it, list_suggestions shows the changes Flow Relay proposes from linked activity and link_evidence attaches a link to an item, list_raid reads the risk register, get_earned_value reads costs and earned value against a baseline and get_portfolio reads the progress, forecast, risks and health of every project of an organization, get_forecast simulates a plan to say how likely each finish date is and plan_whatif tries a what-if question on a copy of the plan. list_automations reads the rules that act on a plan by themselves, list_templates and apply_template add saved structure to a plan, list_approvals reads the change requests of a plan and request_change asks for a change that a second person must approve. resolve_suggestion accepts or dismisses one of those suggestions, create_raid_entry adds an entry to the register, delete_work_item removes an item and everything under it (a project manager can restore it from the change history) and decide_approval approves, rejects or withdraws a change request. generate_plan_review writes a status report from the numbers of the plan. ask_project answers a question from the activity of the project and cites the events it used; pass thread_id to continue a conversation. A commit message, branch name or pull request title that mentions an item key links that work to the item.',
        '',
        'Prompts: handoff_for_branch, onboard_me and weekly_status start the usual flows. The resource flowrelay://projects/{project_id}/handoffs/latest holds the latest handoff of a project as Markdown.',
        '',
        'Access: you see only the tools and prompts this connection can use, so a tool named here may be missing. An API key reaches only the project it was created for and may be limited to reading or to reading and writing without AI. list_untracked_resources and get_portfolio read account-level data, so only an OAuth connection lists them. When the user asks for something a missing tool would do, say that the access of this connection does not include it. An OAuth connection follows the role of the user in each project and the permissions granted at sign-in. When a tool says that a key is refused or lacks a permission, repeat its message to the user as it is: it says what to do next.',
      ].join('\n'),
    },
  );

  trackHandles(server);

  async function getTenantContext() {
    const context = await api.listProjects();

    severalProjects = context.projects.length > 1;

    const activeProjectLost = activeProjectId !== null && !context.projects.some((project) => project.id === activeProjectId);
    if (activeProjectLost) activeProjectId = null;
    const onlyProjectId = context.projects.length === 1 ? context.projects[0].id : null;

    return { context, activeProjectId: activeProjectId ?? onlyProjectId, activeProjectLost };
  }

  async function resolveProject(projectId?: string) {
    const explicitProjectId = normalizeProjectId(projectId);
    if (!explicitProjectId && !activeProjectId && severalProjects) return { projectId: null, project: null };

    const tenant = await getTenantContext();
    if (!explicitProjectId && tenant.activeProjectLost) throw new Error(ACTIVE_PROJECT_LOST);
    const resolvedProjectId = explicitProjectId ?? tenant.activeProjectId;
    if (!resolvedProjectId) return { projectId: null, project: null };

    const project = tenant.context.projects.find((candidate) => candidate.id === resolvedProjectId);
    if (!project) throw new Error(projectNotFoundText(resolvedProjectId));

    return { projectId: resolvedProjectId, project };
  }

  async function requireProject(projectId?: string) {
    const resolved = await resolveProject(projectId);
    if (!resolved.project) throw new Error(PROJECT_REQUIRED);
    return resolved;
  }

  // ── Tool: workspace context ─────────────────────────────────────────

  server.registerTool(
    'get_workspace_context',
    {
      title: 'Workspace context',
      description: 'Show the current Flow Relay context: the workspaces this connection reaches (personal projects and each organization by name), how many projects it can open, the active project and the caller\'s role in it. Use it to check which workspaces and which project are in scope.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { context, activeProjectId } = await getTenantContext();
        const activeProject = activeProjectId
          ? context.projects.find((project) => project.id === activeProjectId) ?? null
          : null;

        const personalCount = context.projects.filter((project) => project.project_type === 'personal').length;
        const roleLine = activeProject
          ? `Role: ${activeProject.access_role}`
          : 'Role: n/a (no project selected)';

        const lines = [
          `Personal projects: ${personalCount}`,
          `Organizations: ${context.organizations.length ? context.organizations.map((org) => `${org.name} (${org.role})`).join(', ') : 'none'}`,
          `Accessible projects: ${context.projects.length}`,
          `Active scope: ${formatProjectScope(activeProject)}`,
          roleLine,
        ];

        return { content: [{ type: 'text', text: lines.join('\n') }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not load workspace context: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list projects ─────────────────────────────────────────────

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description: 'List the projects this connection can access: the one project of an API key, or every personal and organization project of the user with an OAuth connection. Each comes with its id, scope, the prefix of its work item keys and the caller\'s role. The id returned here is the project_id that the generate_* and list tools take.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.list_projects,
      ...(appMetaFor('list_projects') ? { _meta: appMetaFor('list_projects') } : {}),
    },
    structured('list_projects', async () => {
      try {
        const { context, activeProjectId } = await getTenantContext();

        if (context.projects.length === 0) {
          return {
            content: [{
              type: 'text',
              text: 'No accessible projects found. Create a project in Flow Relay or get added to a project team.',
            }],
          };
        }

        const lines = context.projects.map((project) => {
          const active = project.id === activeProjectId ? ' [active]' : '';
          const scope = project.project_type === 'personal'
            ? 'personal'
            : `org:${project.organization_name ?? 'unknown'}`;
          const key = project.key ? `, keys=${project.key}-n` : '';
          const org = project.organization_id ? `, organization_id=${project.organization_id}` : '';
          return `- ${project.name} (${scope}, role=${project.access_role}${key}${org})\n  id: ${project.id}${active}`;
        });

        return {
          content: [{
            type: 'text',
            text: `Projects:\n${lines.join('\n')}`,
          }],
        };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list projects: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  // ── Tool: set active project ────────────────────────────────────────

  server.registerTool(
    'set_active_project',
    {
      title: 'Set the active project',
      description: 'Choose the project that later tools use when project_id is omitted. It matters when an OAuth connection reaches several projects: set it once from a list_projects id, then call generate_handoff / list_events / etc. without repeating project_id. An API key belongs to one project and that project is used automatically. Not required if you always pass project_id explicitly.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id (from list_projects) to set as active. Omit, or set clear, to unset it.'),
        clear: z.boolean().default(false).describe('Clear the active project. When several projects are accessible, generation then requires an explicit project_id again.'),
      }),
      annotations: SESSION_STATE,
    },
    async ({ project_id, clear }: { project_id?: string; clear?: boolean }) => {
      try {
        if (clear || !normalizeProjectId(project_id)) {
          activeProjectId = null;
          return { content: [{ type: 'text', text: 'Active project cleared. A connection that reaches one project keeps using it; with several, pass project_id or set another one.' }] };
        }

        const { context } = await getTenantContext();
        const requestedId = normalizeProjectId(project_id);
        const selected = context.projects.find((project) => project.id === requestedId);
        if (!selected) {
          const refusal: unknown = await api.listHandoffs('active', 1, requestedId).then(() => null, (err: unknown) => err);
          if (refusal instanceof FlowRelayApiError && refusal.code) throw refusal;
          return {
            content: [{
              type: 'text',
              text: `Project not found or inaccessible: ${project_id}. Run list_projects first.`,
            }],
            isError: true,
          };
        }

        activeProjectId = selected.id;
        return {
          content: [{
            type: 'text',
            text: `Active project set to ${selected.name} (${selected.id}).`,
          }],
        };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not set active project: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list handoffs ──────────────────────────────────────────────

  server.registerTool(
    'list_handoffs',
    {
      title: 'List handoffs',
      description: 'List existing handoffs (newest first) with their full content, across all accessible projects or one project. Use this to read what has already been generated before calling generate_handoff. Each row\'s id can be sent to Discord via discord_send_message.',
      inputSchema: z.object({
        status: z.enum(['active', 'archived', 'all']).default('active').describe('active = current handoffs, archived = superseded ones, all = both.'),
        limit: z.number().int().min(1).max(50).default(10).describe('Max handoffs to return (1-50, default 10).'),
        project_id: z.string().optional().describe('Project id (from list_projects) to scope to. Omit to use the active project or the only accessible one. With several projects and none active, it spans all of them.'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.list_handoffs,
      ...(appMetaFor('list_handoffs') ? { _meta: appMetaFor('list_handoffs') } : {}),
    },
    structured('list_handoffs', async ({ status, limit, project_id }: { status: 'active' | 'archived' | 'all'; limit: number; project_id?: string }) => {
      try {
        const resolved = await resolveProject(project_id);
        const { handoffs } = await api.listHandoffs(status, limit, resolved.projectId);

        if (handoffs.length === 0) {
          const scopeLabel = resolved.project ? formatProjectScope(resolved.project) : 'all projects';
          return { content: [{ type: 'text', text: `No ${status} handoffs found in scope: ${scopeLabel}.` }] };
        }

        const text = handoffs.map((h) => {
          let out = `## ${h.title}\n`;
          out += `**Status:** ${h.status} · **Sources:** ${h.sources.join(', ') || 'all'}\n`;
          out += `**Project:** ${h.project_name ?? 'Unknown'}\n`;
          out += `**Created:** ${new Date(h.created_at).toLocaleString()} · **Id:** ${h.id}\n\n`;
          out += `${h.summary}\n`;
          if (h.key_changes?.length) out += `\n**Key changes:**\n${h.key_changes.map((c: string) => `- ${c}`).join('\n')}\n`;
          if (h.decisions.length) out += `\n**Decisions:**\n${h.decisions.map((d: string) => `- ${d}`).join('\n')}\n`;
          if (h.next_steps.length) out += `\n**Next steps:**\n${h.next_steps.map((s: string) => `- ${s}`).join('\n')}\n`;
          if (h.open_questions.length) out += `\n**Open questions:**\n${h.open_questions.map((q: string) => `- ${q}`).join('\n')}\n`;
          return out;
        }).join('\n---\n\n');

        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list handoffs: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  // ── Tool: generate handoff ───────────────────────────────────────────

  server.registerTool(
    'generate_handoff',
    {
      title: 'Generate a handoff',
      description: 'Generate a project handoff: an AI summary of recent activity, key changes, decisions, open questions and next steps for a project. Runs synchronously – waits for completion (tens of seconds) and returns the finished Markdown. Works on the project of the API key, on the active project (set_active_project) or on an explicit project_id from list_projects. Prefer list_handoffs to read an existing one before generating a new one. To scope it, pass sources and/or filters (call list_filter_options first for valid values); omit both to use the project\'s saved scope preferences.',
      inputSchema: z.object({
        sources: z.array(SourceEnum)
          .optional()
          .describe('Restrict to these source ids (omit for all connected sources). Unknown source ids are rejected with 400.'),
        filters: FiltersSchema,
        project_id: z.string().optional().describe('Project id from list_projects. Overrides the active project for this call; required only when several projects are accessible and none is active.'),
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, sources, filters, project_id }: { wait?: boolean; sources?: Array<typeof SOURCES[number]>; filters?: Record<string, SourceFilter>; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { jobId } = await api.generateHandoff(sources, filters, resolved.projectId);
        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(jobId) }] };
        const { job, result } = await api.waitForJob(jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate handoff: ${reason}` }], isError: true };
        }
        const handoff = result as HandoffResult;

        // Server renders the canonical Markdown; fall back for pre-markdown servers.
        const text = handoff.markdown ?? `# ${handoff.title}\n\n${handoff.summary}\n`;
        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate handoff: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list integrations ─────────────────────────────────────────

  server.registerTool(
    'list_integrations',
    {
      title: 'List integrations',
      description: 'List connected integrations. With a project scope it returns the resources bound to that project plus their health (connection status, provider coverage); without one it returns the sources the user has connected. Use it to check what data a generation can draw on.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id (from list_projects) for project-scoped resources. Omit to use the active project or the only accessible one. With several projects and none active, it returns the owner\'s connected sources.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id }: { project_id?: string }) => {
      try {
        const resolved = await resolveProject(project_id);
        const { integrations } = await api.listIntegrations(resolved.projectId);

        if (integrations.length === 0) {
          if (resolved.project) {
            return { content: [{ type: 'text', text: `No integrations configured for project ${resolved.project.name}.` }] };
          }
          return { content: [{ type: 'text', text: 'No integrations connected. Visit https://www.flowrelay.it/integrations to set up.' }] };
        }

        const text = integrations.map((i) => {
          const name = i.workspace_name ? ` (${i.workspace_name})` : '';
          if (i.scope === 'project') {
            const status = i.connection_status ?? 'unknown';
            const providers = i.providers_connected ?? 0;
            return `- **${i.source}**${name} – status: ${status}, providers connected: ${providers}`;
          }
          return `- **${i.source}**${name} – connected ${new Date(i.connected_at).toLocaleDateString()}`;
        }).join('\n');

        return { content: [{ type: 'text', text: `**Connected integrations:**\n${text}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list integrations: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list untracked resources ───────────────────────────────────

  server.registerTool(
    'list_untracked_resources',
    {
      title: 'List untracked resources',
      description: 'List active resources (repos, channels, boards) that produced events recently but are not yet assigned to any project. Use it to spot data the user connected but has not organized into a project yet – mapping them (in the web dashboard) makes their events available to generations.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const resources = await api.listUntrackedResources();

        if (resources.length === 0) {
          return {
            content: [{
              type: 'text',
              text: 'All discovered active resources are already tracked in your projects. Good job!',
            }],
          };
        }

        const text = resources.map((r) => {
          return `- **[${r.source}]** ${r.resource_name} (type: ${r.resource_type}, id: ${r.resource_id})`;
        }).join('\n');

        return {
          content: [{
            type: 'text',
            text: `**Untracked active resources:**\n${text}\n\n*Note: Map these resources to Flow Relay projects in the web dashboard to start tracking their events.*`,
          }],
        };
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to list untracked resources: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list recent events ─────────────────────────────────────────

  server.registerTool(
    'list_events',
    {
      title: 'List activity events',
      description: 'List recent raw context events (individual pieces of tracked activity: a push, a message, an issue update) newest first. Use it to inspect the underlying signal a generation would draw on, or to check whether a source is producing data. With a project scope it is limited to that project\'s bound resources.',
      inputSchema: z.object({
        source: SourceEnum
          .optional()
          .describe('Restrict to one source id (e.g. "github"). Unknown ids are rejected with 400.'),
        limit: z.number().int().min(1).max(100).default(20).describe('Max events to return (1-100, default 20).'),
        project_id: z.string().optional().describe('Project id (from list_projects) to scope to. Omit to use the active project or the only accessible one. With several projects and none active, it returns the owner\'s personal-stream events.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ source, limit, project_id }: { source?: typeof SOURCES[number]; limit: number; project_id?: string }) => {
      try {
        const resolved = await resolveProject(project_id);
        const { events } = await api.listEvents(source, limit, resolved.projectId);

        if (events.length === 0) {
          const scopeLabel = formatProjectScope(resolved.project);
          return { content: [{ type: 'text', text: `No recent events${source ? ` from ${source}` : ''} in scope: ${scopeLabel}.` }] };
        }

        const text = events.map((e) => {
          const time = new Date(e.created_at).toLocaleString();
          const author = e.user_id ? ` user=${e.user_id}` : '';
          return `- **[${e.source}/${e.event_type}]** ${e.title} _(${time})_${author}`;
        }).join('\n');

        return { content: [{ type: 'text', text: `**Recent events:**\n${fenceUntrusted('flowrelay-events', text)}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list events: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: discord list channels ──────────────────────────────────────

  server.registerTool(
    'discord_list_channels',
    {
      title: 'List Discord channels',
      description: 'List the text channels in the Discord server connected to this account, each with its id. Call this to get a channel_id before discord_send_message.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { channels } = await api.discordListChannels();

        if (channels.length === 0) {
          return { content: [{ type: 'text', text: 'No text channels found in the connected Discord server.' }] };
        }

        const text = channels.map((ch) => {
          const topic = ch.topic ? ` – ${ch.topic}` : '';
          return `- **#${ch.name}** (${ch.id})${topic}`;
        }).join('\n');

        return { content: [{ type: 'text', text: `**Discord channels:**\n${text}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list Discord channels: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: discord send message ──────────────────────────────────────

  server.registerTool(
    'discord_send_message',
    {
      title: 'Send to Discord',
      description: 'Send to a Discord channel in your connected server. Provide exactly one of: content (inline text); handoff_id or insight_id (sends that artifact, rendered to Markdown, as a .md file attachment); or artifact (last_handoff / last_correlation / last_onboarding / last_architecture / last_release_notes, with project_id) to send the latest active artifact of that kind.',
      inputSchema: z.object({
        channel_id: z.string().describe('Discord channel id from discord_list_channels.'),
        content: z.string().optional().describe('Inline message text. Mutually exclusive with handoff_id / insight_id / artifact'),
        handoff_id: z.string().optional().describe('Id of a handoff (from list_handoffs) to render and attach as a .md file'),
        insight_id: z.string().optional().describe('Id of an insight (from list_insights) to render and attach as a .md file'),
        artifact: z
          .enum(['last_handoff', 'last_correlation', 'last_onboarding', 'last_architecture', 'last_release_notes'])
          .optional()
          .describe('Send the latest active artifact of this kind. Requires project_id'),
        project_id: z.string().optional().describe('Project UUID. Required only when artifact is set'),
      }),
      annotations: DESTRUCTIVE_ONCE,
    },
    async ({
      channel_id,
      content,
      handoff_id,
      insight_id,
      artifact,
      project_id,
    }: {
      channel_id: string;
      content?: string;
      handoff_id?: string;
      insight_id?: string;
      artifact?: 'last_handoff' | 'last_correlation' | 'last_onboarding' | 'last_architecture' | 'last_release_notes';
      project_id?: string;
    }) => {
      if (!content && !handoff_id && !insight_id && !artifact) {
        return { content: [{ type: 'text', text: 'Provide content, handoff_id, insight_id, or artifact.' }], isError: true };
      }
      try {
        const result = await api.discordSendMessage(channel_id, { content, handoff_id, insight_id, artifact, project_id });
        return { content: [{ type: 'text', text: `Message sent (ID: ${result.message_id})` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to send message: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: generate correlation insight ──────────────────────────────

  server.registerTool(
    'generate_correlation_insight',
    {
      title: 'Generate a correlation insight',
      description: 'Generate a cross-source correlation insight: finds related events across different sources (e.g. a Slack thread, a Jira ticket and the PR that resolved it) and surfaces the links, patterns and open threads. Use when the user wants to understand how activity connects across tools. Runs synchronously and returns Markdown. Call list_filter_options before using filters.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects to generate the insight for.'),
        sources: z.array(SourceEnum).optional().describe('Restrict to these source ids (e.g. "github", "slack"). Unknown ids are rejected with 400.'),
        filters: FiltersSchema,
        lookback_hours: z.number().int().optional().describe('Hours of activity to analyze (1-2160, default 168 = 7 days).'),
        max_events: z.number().int().optional().describe('Cap on events processed (1-1000, default 150).'),
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, project_id, sources, filters, lookback_hours, max_events }: { wait?: boolean; project_id: string; sources?: Array<typeof SOURCES[number]>; filters?: Record<string, SourceFilter>; lookback_hours?: number; max_events?: number }) => {
      try {
        const res = await api.generateInsight(project_id, 'correlation', {
          sources,
          filters,
          lookbackHours: lookback_hours,
          maxEvents: max_events,
        });

        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(res.jobId) }] };
        const { job, result } = await api.waitForJob(res.jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate correlation insight: ${reason}` }], isError: true };
        }

        const insight = result as InsightResult;
        return { content: [{ type: 'text', text: insight.markdown ?? `# ${insight.title}\n\n${insight.summary}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate correlation insight: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: generate onboarding brief ──────────────────────────────────

  server.registerTool(
    'generate_onboarding_brief',
    {
      title: 'Generate an onboarding brief',
      description: 'Generate an onboarding brief: a getting-started guide for someone new to the project – key people, key decisions, pitfalls and recommended reading drawn from recent activity. Use when a new team member needs to get up to speed. Runs synchronously and returns Markdown. Call list_filter_options before using filters.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects to generate the brief for.'),
        sources: z.array(SourceEnum).optional().describe('Restrict to these source ids. Unknown ids are rejected with 400.'),
        filters: FiltersSchema,
        new_member_role: z.string().optional().describe('Role/focus of the person being onboarded (e.g. "backend engineer"). Tailors the brief.'),
        focus_area: z.string().optional().describe('Repository or feature area they will work on. Narrows the brief.'),
        lookback_days: z.number().int().optional().describe('Days of history to review (1-365, default 30).'),
        max_events: z.number().int().optional().describe('Cap on events processed (1-1000, default 400).'),
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, project_id, sources, filters, new_member_role, focus_area, lookback_days, max_events }: { wait?: boolean; project_id: string; sources?: Array<typeof SOURCES[number]>; filters?: Record<string, SourceFilter>; new_member_role?: string; focus_area?: string; lookback_days?: number; max_events?: number }) => {
      try {
        const res = await api.generateInsight(project_id, 'onboarding', {
          sources,
          filters,
          newMemberRole: new_member_role,
          focusArea: focus_area,
          lookbackDays: lookback_days,
          maxEvents: max_events,
        });

        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(res.jobId) }] };
        const { job, result } = await api.waitForJob(res.jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate onboarding brief: ${reason}` }], isError: true };
        }

        const insight = result as InsightResult;
        return { content: [{ type: 'text', text: insight.markdown ?? `# ${insight.title}\n\n${insight.summary}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate onboarding brief: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: generate architecture insight ─────────────────────────────

  server.registerTool(
    'generate_architecture_insight',
    {
      title: 'Generate an architecture insight',
      description: 'Generate an architecture insight: trade-offs, risks, patterns and recommendations inferred from the project\'s code activity (requires a connected code source – github, gitlab, bitbucket or azure_devops). This is the deepest insight (it runs extended reasoning). Use for technical review of architectural direction. Runs synchronously and returns Markdown. Call list_filter_options before using filters.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects to generate the insight for.'),
        sources: z.array(SourceEnum).optional().describe('Restrict to these source ids. Unknown ids are rejected with 400.'),
        filters: FiltersSchema,
        focus_question: z.string().optional().describe('A specific architectural question or component to investigate (e.g. "is the billing layer coupled to providers?").'),
        lookback_days: z.number().int().optional().describe('Days of history to review (1-365, default 14).'),
        max_events: z.number().int().optional().describe('Cap on events processed (1-1000, default 250).'),
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, project_id, sources, filters, focus_question, lookback_days, max_events }: { wait?: boolean; project_id: string; sources?: Array<typeof SOURCES[number]>; filters?: Record<string, SourceFilter>; focus_question?: string; lookback_days?: number; max_events?: number }) => {
      try {
        const res = await api.generateInsight(project_id, 'architecture', {
          sources,
          filters,
          focusQuestion: focus_question,
          lookbackDays: lookback_days,
          maxEvents: max_events,
        });

        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(res.jobId) }] };
        const { job, result } = await api.waitForJob(res.jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate architecture insight: ${reason}` }], isError: true };
        }

        const insight = result as InsightResult;
        return { content: [{ type: 'text', text: insight.markdown ?? `# ${insight.title}\n\n${insight.summary}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate architecture insight: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  // ── Tool: list insights ─────────────────────────────────────────────

  server.registerTool(
    'generate_release_notes',
    {
      title: 'Generate release notes',
      description: 'Generate release notes or a PR description from recent code activity (commits, PRs, builds). Runs synchronously and returns Markdown.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects.'),
        source: SourceEnum.default('github').describe('Code source id (github, gitlab, bitbucket, azure_devops).'),
        repo: z.string().optional().describe('Repository name to scope changes to.'),
        style: z.enum(['release_notes', 'pr_description']).default('release_notes').describe('Output style.'),
        filters: FiltersSchema,
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, project_id, source, repo, style, filters }: { wait?: boolean; project_id: string; source?: typeof SOURCES[number]; repo?: string; style?: 'release_notes' | 'pr_description'; filters?: Record<string, SourceFilter> }) => {
      try {
        const res = await api.generateInsight(project_id, 'release_notes', { source, repo, style, filters });
        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(res.jobId) }] };
        const { job, result } = await api.waitForJob(res.jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate release notes: ${reason}` }], isError: true };
        }
        const insight = result as InsightResult;
        return { content: [{ type: 'text', text: insight.markdown ?? `# ${insight.title}\n\n${insight.summary}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate release notes: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_digests',
    {
      title: 'List digests',
      description: 'List past scheduled activity digests for a project.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects.'),
        limit: z.number().int().min(1).max(50).default(10).describe('Max digests to return (1-50, default 10).'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id, limit }: { project_id: string; limit: number }) => {
      try {
        const { digests } = await api.listDigests(project_id, limit);
        if (digests.length === 0) {
          return { content: [{ type: 'text', text: 'No digests found for this project.' }] };
        }
        const text = digests.map((d) => d.markdown).join('\n\n---\n\n');
        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to list digests: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_insights',
    {
      title: 'List insights',
      description: 'List existing insights for a project (newest first) with their content. Use this to read what has already been generated before calling generate_*_insight. Each row\'s id can be sent to Discord via discord_send_message.',
      inputSchema: z.object({
        project_id: z.string().describe('Project id from list_projects to list insights for.'),
        kind: z.enum(['onboarding_brief', 'cross_source_correlation', 'architecture_insight', 'release_notes', 'plan_review']).optional().describe('Restrict to one kind. Omit for all kinds.'),
        status: z.enum(['active', 'archived', 'all']).default('active').describe('active = current, archived = superseded, all = both.'),
        limit: z.number().int().min(1).max(50).default(20).describe('Max insights to return (1-50, default 20).'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.list_insights,
      ...(appMetaFor('list_insights') ? { _meta: appMetaFor('list_insights') } : {}),
    },
    structured('list_insights', async ({ project_id, kind, status, limit }: { project_id: string; kind?: 'onboarding_brief' | 'cross_source_correlation' | 'architecture_insight' | 'release_notes' | 'plan_review'; status: 'active' | 'archived' | 'all'; limit: number }) => {
      try {
        const { insights } = await api.listInsights(project_id, kind, status, limit);
        if (insights.length === 0) {
          return { content: [{ type: 'text', text: `No ${status} insights found.` }] };
        }

        const text = insights.map((insight) => {
          return `## ${insight.title} (${insight.kind})\n**Status:** ${insight.status} · **Created:** ${new Date(insight.created_at).toLocaleString()} · **Id:** ${insight.id}\n\n${insight.summary}`;
        }).join('\n---\n\n');

        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to list insights: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  // ── Tool: ask project ───────────────────────────────────────────────

  server.registerTool(
    'ask_project',
    {
      title: 'Ask the project',
      description: 'Ask the project a question and get an answer grounded in its activity, with the sources it used. The agent searches the project, reads what it finds and cites every claim; if the project does not contain the answer it says so. Tiers: auto (default) picks the cheapest tier that can answer, quick answers from the thread, standard searches the project, deep runs a longer analysis. Pass thread_id to continue a conversation.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        question: z.string().min(3).max(4000).describe('The question, in words, about the project.'),
        tier: z.enum(['auto', 'quick', 'standard', 'deep']).optional().describe('auto (default) picks the tier; deep is a deliberate, slower analysis.'),
        thread_id: z.string().optional().describe('A thread id from a previous answer, to continue that conversation.'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.ask_project,
      ...(appMetaFor('ask_project') ? { _meta: appMetaFor('ask_project') } : {}),
    },
    structured('ask_project', async ({ project_id, question, tier, thread_id }: { project_id?: string; question: string; tier?: 'auto' | 'quick' | 'standard' | 'deep'; thread_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const result = await api.askProject(resolved.projectId, question, { tier, threadId: thread_id });
        return { content: [{ type: 'text', text: askText(result) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not answer: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  // ── Tool: list filter options ───────────────────────────────────────

  server.registerTool(
    'list_filter_options',
    {
      title: 'List filter options',
      description: 'List the real per-source filter values (resources, branches, event types, priorities) available for a project. These are the values the "filters" argument of generate_handoff and the generate_*_insight tools accepts: a resource id goes into filters[source].projects, a branch name into .branches, an event type into .eventTypes and a priority into .priorities. A value that is not listed here matches no events.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project scope. Omit to use the active project.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id }: { project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { filters, figma } = await api.getHandoffFilters(resolved.projectId);
        const sources = Object.keys(filters);
        if (sources.length === 0) {
          return { content: [{ type: 'text', text: `No connected sources with filter options for ${resolved.project.name}.` }] };
        }

        const blocks = sources.map((src) => {
          const f = filters[src];
          const lines = [`### ${src}`];
          if (f.projects?.length) {
            const items = f.projects.slice(0, 50).map((p) => (p.label && p.label !== p.id ? `${p.label} (id: ${p.id})` : p.id));
            const more = f.projects.length > 50 ? ` (+${f.projects.length - 50} more)` : '';
            lines.push(`- Resources: ${items.join(', ')}${more}`);
          }
          if (f.branches?.length) lines.push(`- Branches: ${f.branches.map((b) => b.value).join(', ')}`);
          if (f.eventTypes?.length) lines.push(`- Event types: ${f.eventTypes.map((e) => e.value).join(', ')}`);
          if (f.priorities?.length) lines.push(`- Priorities: ${f.priorities.map((p) => p.value).join(', ')}`);
          return lines.join('\n');
        });

        if (figma && !figma.selectable) {
          blocks.push(
            '### figma\n- NOT selectable on this project: Figma visual context requires the Global processing region. ' +
              (figma.canManageResidency
                ? 'Switch the project to Global in its Data Residency settings first.'
                : 'Ask an organization admin to switch the project to Global first.'),
          );
        }

        return { content: [{ type: 'text', text: `Filter options for ${resolved.project.name}:\n\n${blocks.join('\n\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not load filter options: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_work_items',
    {
      title: 'List work items',
      description: 'List the work items (tasks and milestones) of a project plan with key, status, progress, dates and assignees, ordered by item number. Filter by status or to your own assignments. Dates are wall-clock times in the plan time zone. When the reply ends with a cursor, pass it back as cursor to read the next page.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        status: z.array(z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'])).optional().describe('Only items in these statuses. Omit for every status.'),
        mine: z.boolean().default(false).describe('Only items assigned to you.'),
        limit: z.number().int().min(1).max(200).default(50).describe('Max items to return (1-200, default 50).'),
        cursor: z.number().int().min(0).optional().describe('The cursor printed at the end of a previous page.'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.list_work_items,
      ...(appMetaFor('list_work_items') ? { _meta: appMetaFor('list_work_items') } : {}),
    },
    structured('list_work_items', async ({ project_id, status, mine, limit, cursor }: { project_id?: string; status?: string[]; mine: boolean; limit: number; cursor?: number }) => {
      try {
        const resolved = await requireProject(project_id);
        const page = await api.listWorkItems(resolved.projectId, { status, assignee: mine ? 'me' : undefined, limit, cursor });
        if (page.items.length === 0) {
          return { content: [{ type: 'text', text: `No work items found in ${resolved.project.name}.` }] };
        }
        const more = page.nextCursor !== null ? `\n\nMore items: call again with cursor=${page.nextCursor}` : '';
        const text = `Work items in ${resolved.project.name} (times in ${page.timezone}):\n${page.items.map(workItemLine).join('\n')}${more}`;
        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list work items: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'get_work_item',
    {
      title: 'Read a work item',
      description: 'Read one work item by key (such as FR-12) or id: description, progress, dates, assignees, dependencies, linked evidence (commits, pull requests, deploys, messages) and the comment count.',
      inputSchema: z.object({
        ref: z.string().min(1).max(100).describe('Item key such as FR-12, or the item id.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.get_work_item,
      ...(appMetaFor('get_work_item') ? { _meta: appMetaFor('get_work_item') } : {}),
    },
    structured('get_work_item', async ({ ref, project_id }: { ref: string; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { timezone, item } = await api.getWorkItem(resolved.projectId, ref);
        return { content: [{ type: 'text', text: workItemDetail(item, timezone) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not read work item: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'list_my_work',
    {
      title: 'List my work',
      description: 'List the work items assigned to you across every accessible project: open items plus the ones finished in the last 7 days, with status, progress and dates. Use it to answer "what should I work on next".',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { items } = await api.listMyWork();
        if (items.length === 0) {
          return { content: [{ type: 'text', text: 'Nothing is assigned to you right now.' }] };
        }
        const text = `Your work:\n${items.map((item) => `${workItemLine(item)} – ${item.project.name}`).join('\n')}`;
        return { content: [{ type: 'text', text }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list your work: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'create_work_item',
    {
      title: 'Create a work item',
      description: 'Create a work item (task or milestone) in a project plan and return it with its key. Dates are wall-clock times in the plan time zone. Contributors can create items when the project allows it and can assign only themselves. Not idempotent: calling it twice creates two items.',
      inputSchema: z.object({
        title: z.string().min(1).max(500).describe('Item title, 1-500 characters.'),
        description: z.string().max(50000).optional().describe('Description in plain text or Markdown.'),
        parent: z.string().optional().describe('Key or id of the parent item (such as FR-3) to nest the new item under. Omit for a top-level item.'),
        kind: z.enum(['task', 'milestone']).optional().describe('task (default) or milestone.'),
        status: z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled']).optional().describe('Initial status (default todo).'),
        priority: z.number().int().min(0).max(4).optional().describe('0 lowest, 1 low, 2 medium (default), 3 high, 4 urgent.'),
        duration: z.string().optional().describe('Duration such as "4h", "3d", "2w", "3ed" (elapsed days) or "2d?" (an estimate).'),
        deadline: z.string().optional().describe('Deadline as YYYY-MM-DD or YYYY-MM-DDTHH:mm in the plan time zone.'),
        assign_to_me: z.boolean().default(false).describe('Assign the new item to yourself.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: MUTATING,
    },
    async ({ title, description, parent, kind, status, priority, duration, deadline, assign_to_me, project_id }: { title: string; description?: string; parent?: string; kind?: 'task' | 'milestone'; status?: string; priority?: number; duration?: string; deadline?: string; assign_to_me: boolean; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { item } = await api.createWorkItem(resolved.projectId, {
          title,
          description,
          parent,
          kind,
          status,
          priority,
          duration,
          deadline,
          assignee: assign_to_me ? 'me' : undefined,
        });
        return { content: [{ type: 'text', text: `Created ${item.key}: ${item.title}\n${item.url}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not create work item: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'update_work_item',
    {
      title: 'Update a work item',
      description: 'Update a work item by key or id: status, progress, title, description, priority, the blocked flag, duration or deadline. Sending the same values again leaves the item unchanged. Contributors can update items assigned to them or created by them; changing dates or durations may need a project manager.',
      inputSchema: z.object({
        ref: z.string().min(1).max(100).describe('Item key such as FR-12, or the item id.'),
        status: z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled']).optional().describe('New status.'),
        percent_complete: z.number().int().min(0).max(100).optional().describe('Progress 0-100. 100 marks the item done.'),
        title: z.string().min(1).max(500).optional().describe('New title, 1-500 characters.'),
        description: z.string().max(50000).optional().describe('New description in plain text or Markdown.'),
        priority: z.number().int().min(0).max(4).optional().describe('0 lowest, 1 low, 2 medium, 3 high, 4 urgent.'),
        blocked: z.boolean().optional().describe('Flag or unflag the item as blocked. A flag, not a status.'),
        duration: z.string().optional().describe('Duration such as "4h", "3d", "2w", "3ed" (elapsed days) or "2d?" (an estimate).'),
        deadline: z.string().nullable().optional().describe('Deadline as YYYY-MM-DD or YYYY-MM-DDTHH:mm in the plan time zone, or null to clear it.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: DESTRUCTIVE,
    },
    async ({ ref, status, percent_complete, title, description, priority, blocked, duration, deadline, project_id }: { ref: string; status?: string; percent_complete?: number; title?: string; description?: string; priority?: number; blocked?: boolean; duration?: string; deadline?: string | null; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { item } = await api.updateWorkItem(resolved.projectId, ref, {
          status,
          percentComplete: percent_complete,
          title,
          description,
          priority,
          blocked,
          duration,
          deadline,
        });
        return { content: [{ type: 'text', text: `Updated ${item.key} [${item.status}] ${item.percentComplete}%: ${item.title}\n${item.url}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not update work item: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_suggestions',
    {
      title: 'List suggestions',
      description: 'List the pending suggestions in a project plan that you can act on: status changes proposed from linked activity (an opened or merged pull request, a deploy), new items from meeting action items, dependencies from tracker links and activity suggested as evidence for an item. Nothing changes until someone accepts a suggestion, in Flow Relay or with resolve_suggestion.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id }: { project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { suggestions } = await api.listSuggestions(resolved.projectId);
        if (suggestions.length === 0) {
          return { content: [{ type: 'text', text: `No pending suggestions in ${resolved.project.name}.` }] };
        }
        return { content: [{ type: 'text', text: `Pending suggestions in ${resolved.project.name}:\n${suggestions.map(suggestionLine).join('\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list suggestions: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'link_evidence',
    {
      title: 'Link evidence to a work item',
      description: 'Link work to a work item as evidence: a pull request, commit, build, deploy, incident, document or any other https link. The link joins the activity trail of the item and counts toward its evidence coverage. Sending the same link again leaves the item unchanged. Viewers cannot link.',
      inputSchema: z.object({
        ref: z.string().min(1).max(100).describe('Item key such as FR-12, or the item id.'),
        url: z.string().min(1).max(500).describe('The https link to attach.'),
        title: z.string().min(1).max(300).optional().describe('Short title for the link. Defaults to the link itself.'),
        kind: z.enum(['commit', 'branch', 'pull_request', 'review', 'build', 'deploy', 'incident', 'ticket', 'message', 'meeting', 'document', 'other']).optional().describe('What the link points to (default other).'),
        occurred_at: z.string().optional().describe('When the work happened, as an ISO 8601 date and time. Defaults to now.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: WRITE_IDEMPOTENT,
    },
    async ({ ref, url, title, kind, occurred_at, project_id }: { ref: string; url: string; title?: string; kind?: string; occurred_at?: string; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const linked = await api.linkEvidence(resolved.projectId, ref, { url, title, kind, occurredAt: occurred_at });
        return { content: [{ type: 'text', text: `Linked ${linked.url} to ${ref}.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not link evidence: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'generate_plan_review',
    {
      title: 'Generate a plan review',
      description: 'Write a status report for a project plan: progress, concerns, the outlook of each upcoming milestone, suggested register entries and next steps. Every date, variance and index comes from the plan itself; the model only writes the narrative from the plan facts and the last 14 days of linked activity. Runs synchronously and returns Markdown. Viewers cannot generate.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        filters: FiltersSchema,
        wait: z.boolean().optional().describe('Set false to return the job id at once instead of waiting for the artifact; read it later from the flowrelay://jobs/{job_id} resource.'),
      }),
      annotations: MUTATING,
    },
    async ({ wait, project_id, filters }: { wait?: boolean; project_id?: string; filters?: Record<string, SourceFilter> }) => {
      try {
        const resolved = await requireProject(project_id);
        const res = await api.generateInsight(resolved.projectId, 'plan_review', { filters });
        if (wait === false) return { content: [{ type: 'text', text: jobStartedText(res.jobId) }] };
        const { job, result } = await api.waitForJob(res.jobId);
        if (job.status === 'failed' || !result) {
          const reason = jobFailureReason(job);
          return { content: [{ type: 'text', text: `Could not generate the plan review: ${reason}` }], isError: true };
        }
        const insight = result as InsightResult;
        return { content: [{ type: 'text', text: insight.markdown ?? `# ${insight.title}\n\n${insight.summary}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not generate the plan review: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'get_earned_value',
    {
      title: 'Read earned value',
      description: 'Read the cost picture of a project plan at its status date: planned and actual cost, and the earned value figures (planned value, earned value, variances, SPI, CPI, TCPI and the estimates at completion) measured against a baseline. Amounts are in the currency of the organization. Project managers only, on plans that include costs.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        baseline: z.number().int().min(0).max(10).optional().describe('Baseline slot to measure against, 0 to 10 (default 0).'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.get_earned_value,
      ...(appMetaFor('get_earned_value') ? { _meta: appMetaFor('get_earned_value') } : {}),
    },
    structured('get_earned_value', async ({ project_id, baseline }: { project_id?: string; baseline?: number }) => {
      try {
        const resolved = await requireProject(project_id);
        const evm = await api.getEarnedValue(resolved.projectId, baseline);
        return { content: [{ type: 'text', text: earnedValueText(resolved.project.name, evm) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not read earned value: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'list_raid',
    {
      title: 'List the RAID register',
      description: 'List the RAID register of a project plan: risks, assumptions, issues, decisions and dependencies, highest number first, with their score (probability times impact) and response. Entries that are not closed by default.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        kind: z.enum(['risk', 'assumption', 'issue', 'decision', 'dependency']).optional().describe('Restrict to one type. Omit for all types.'),
        status: z.enum(['open', 'monitoring', 'closed', 'all']).optional().describe('Restrict to one status, or all. Omit for every entry that is not closed.'),
        limit: z.number().int().min(1).max(200).default(50).describe('Max entries to return (1-200, default 50).'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.list_raid,
      ...(appMetaFor('list_raid') ? { _meta: appMetaFor('list_raid') } : {}),
    },
    structured('list_raid', async ({ project_id, kind, status, limit }: { project_id?: string; kind?: string; status?: string; limit?: number }) => {
      try {
        const resolved = await requireProject(project_id);
        const { entries } = await api.listRaid(resolved.projectId, { kind, status, limit });
        if (entries.length === 0) {
          return { content: [{ type: 'text', text: `No register entries match in ${resolved.project.name}.` }] };
        }
        return { content: [{ type: 'text', text: `RAID register of ${resolved.project.name}:\n${entries.map(raidLine).join('\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list the register: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'get_portfolio',
    {
      title: 'Read the portfolio',
      description: 'Read the portfolio of an organization: every project you can open with its progress, forecast finish, next milestone, open risks and health (on track, at risk or off track: computed every night from the plan and the build, deploy and incident signals, or set by hand by a project manager). Use it to see which projects need attention.',
      inputSchema: z.object({
        organization_id: z.string().describe('Organization id: shown as organization_id on the projects of list_projects.'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.get_portfolio,
      ...(appMetaFor('get_portfolio') ? { _meta: appMetaFor('get_portfolio') } : {}),
    },
    structured('get_portfolio', async ({ organization_id }: { organization_id: string }) => {
      try {
        const portfolio = await api.getPortfolio(organization_id);
        return { content: [{ type: 'text', text: portfolioText(portfolio) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not read the portfolio: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'get_forecast',
    {
      title: 'Forecast the finish',
      description: 'Forecast when a project plan will finish by simulating it thousands of times: the finish of the project and of each milestone as the date by which half, four out of five and nineteen out of twenty of the runs are done, the chance of meeting the target finish or a milestone deadline and the items most often on the critical path. Mode schedule (default) varies the durations of the plan (uncertainty low, medium or high); mode throughput uses how many items the team finished each week over the last twelve weeks.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        mode: z.enum(['schedule', 'throughput']).optional().describe('schedule varies the durations of the plan (default); throughput uses the weekly pace of the team.'),
        uncertainty: z.enum(['low', 'medium', 'high']).optional().describe('How much the durations may vary in schedule mode (default medium).'),
      }),
      annotations: READ_ONLY,
      outputSchema: OUTPUT_SCHEMAS.get_forecast,
      ...(appMetaFor('get_forecast') ? { _meta: appMetaFor('get_forecast') } : {}),
    },
    structured('get_forecast', async ({ project_id, mode, uncertainty }: { project_id?: string; mode?: string; uncertainty?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const forecast = await api.getForecast(resolved.projectId, { mode, uncertainty });
        return { content: [{ type: 'text', text: forecastText(resolved.project.name, forecast) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not forecast: ${(err as Error).message}` }], isError: true };
      }
    }),
  );

  server.registerTool(
    'plan_whatif',
    {
      title: 'Ask a what-if',
      description: 'Ask a what-if question about a project plan, for example: what if the payment integration takes three weeks longer? The model turns the question into changes to the work (a duration, a delay, a cancellation, a link) and the scheduler computes the new finish of the project and of each milestone and how many items move. Nothing is saved and the plan is not changed.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        question: z.string().min(5).max(500).describe('The what-if question, in words, about the work of the plan.'),
      }),
      annotations: MUTATING,
    },
    async ({ project_id, question }: { project_id?: string; question: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const result = await api.planWhatIf(resolved.projectId, question);
        return { content: [{ type: 'text', text: whatIfText(result) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not answer the what-if: ${(err as Error).message}` }], isError: true };
      }
    },
  );



  server.registerTool(
    'list_automations',
    {
      title: 'List automations',
      description: 'List the automation rules of a project plan: what starts each one, what it checks and what it does, how many times it ran and how the last run went. Read only, the rules are changed in the app.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id }: { project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { automations } = await api.listAutomations(resolved.projectId);
        if (automations.length === 0) return { content: [{ type: 'text', text: `${resolved.project.name} has no automation rules.` }] };
        return { content: [{ type: 'text', text: `Automation rules of ${resolved.project.name}:\n${automations.map(automationLine).join('\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list the automations: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_templates',
    {
      title: 'List templates',
      description: 'List the templates saved for a project plan, either a whole plan or one item with its subtasks, with the id to give to apply_template. A template keeps names, notes, durations and links, never people or dates.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id }: { project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { templates } = await api.listTemplates(resolved.projectId);
        if (templates.length === 0) return { content: [{ type: 'text', text: `No templates are saved for ${resolved.project.name}.` }] };
        return { content: [{ type: 'text', text: `Templates for ${resolved.project.name}:\n${templates.map(templateLine).join('\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list the templates: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'apply_template',
    {
      title: 'Apply a template',
      description: 'Add the items of a saved template to a project plan, at the top level or under an existing item. Only project managers can do it. Creates items in the plan, which the change history can undo.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        template_id: z.string().describe('Template id from list_templates.'),
        parent: z.string().optional().describe('Item key such as FR-12 or item id to add the template under. Omit for the top level.'),
      }),
      annotations: MUTATING,
    },
    async ({ project_id, template_id, parent }: { project_id?: string; template_id: string; parent?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const result = await api.applyTemplate(resolved.projectId, template_id, parent);
        return { content: [{ type: 'text', text: `Added ${result.created} item${result.created === 1 ? '' : 's'} from the template to ${resolved.project.name}.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not apply the template: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'list_approvals',
    {
      title: 'List approvals',
      description: 'List the change requests of a project plan: what was asked in plain language, who asked, who decided and what they said. Applies to organization projects.',
      inputSchema: z.object({
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
        pending_only: z.boolean().optional().describe('Only the requests waiting for a decision.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ project_id, pending_only }: { project_id?: string; pending_only?: boolean }) => {
      try {
        const resolved = await requireProject(project_id);
        const { approvals } = await api.listApprovals(resolved.projectId, pending_only === true);
        if (approvals.length === 0) return { content: [{ type: 'text', text: `${resolved.project.name} has no change requests${pending_only ? ' waiting for a decision' : ''}.` }] };
        return { content: [{ type: 'text', text: `Change requests of ${resolved.project.name}:\n${approvals.map(approvalLine).join('\n')}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not list the change requests: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'request_change',
    {
      title: 'Request a change',
      description: 'Ask for a change to a work item that a second person must approve, when you may not make it directly or want it reviewed: status, progress, priority, the blocked flag, duration or deadline. The approvers are notified and approving applies the change. This only creates a request: nothing changes in the plan yet. Organization projects only.',
      inputSchema: z.object({
        ref: z.string().min(1).max(100).describe('Item key such as FR-12, or the item id.'),
        title: z.string().min(1).max(200).describe('What you want changed, in a few words.'),
        note: z.string().max(2000).optional().describe('Why the change is needed.'),
        status: z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled']).optional().describe('New status.'),
        percent_complete: z.number().int().min(0).max(100).optional().describe('Progress 0-100.'),
        priority: z.number().int().min(0).max(4).optional().describe('0 lowest, 1 low, 2 medium, 3 high, 4 urgent.'),
        blocked: z.boolean().optional().describe('Flag or unflag the item as blocked.'),
        duration: z.string().optional().describe('Duration such as "4h", "3d", "2w", "3ed" (elapsed days) or "2d?" (an estimate).'),
        deadline: z.string().nullable().optional().describe('Deadline as YYYY-MM-DD or YYYY-MM-DDTHH:mm in the plan time zone, or null to clear it.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: MUTATING,
    },
    async ({ ref, title, note, status, percent_complete, priority, blocked, duration, deadline, project_id }: { ref: string; title: string; note?: string; status?: string; percent_complete?: number; priority?: number; blocked?: boolean; duration?: string; deadline?: string | null; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const changes = Object.fromEntries(
          Object.entries({ status, percentComplete: percent_complete, priority, blocked, duration, deadline }).filter(([, v]) => v !== undefined),
        );
        if (Object.keys(changes).length === 0) return { content: [{ type: 'text', text: 'Give at least one change to ask for.' }], isError: true };
        await api.requestChange(resolved.projectId, { item: ref, title, note, changes });
        return { content: [{ type: 'text', text: `Change request sent to the approvers of ${resolved.project.name}: "${title}". Nothing changes in the plan until someone else approves it.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not send the change request: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'resolve_suggestion',
    {
      title: 'Accept or dismiss a suggestion',
      description: 'Accept or dismiss one pending suggestion from list_suggestions. Accepting applies it to the plan as the user behind the connection: a status change, a new item, a dependency or an evidence link. Dismissing hides it. Accepting changes the plan, so confirm with the user first.',
      inputSchema: z.object({
        suggestion_id: z.string().min(1).describe('Suggestion id from list_suggestions.'),
        action: z.enum(['accept', 'dismiss']).describe('accept applies the suggestion to the plan, dismiss hides it.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: DESTRUCTIVE_ONCE,
    },
    async ({ suggestion_id, action, project_id }: { suggestion_id: string; action: 'accept' | 'dismiss'; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { status } = await api.resolveSuggestion(resolved.projectId, suggestion_id, action);
        return { content: [{ type: 'text', text: `Suggestion ${suggestion_id} ${status ?? (action === 'accept' ? 'accepted' : 'dismissed')} in ${resolved.project.name}.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not resolve the suggestion: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'create_raid_entry',
    {
      title: 'Add a RAID entry',
      description: 'Add an entry to the RAID register of a project plan: a risk, assumption, issue, decision or dependency. Probability and impact are scores from 1 to 5 and their product is the score list_raid shows. Viewers cannot add.',
      inputSchema: z.object({
        kind: z.enum(['risk', 'assumption', 'issue', 'decision', 'dependency']).describe('What the entry is.'),
        title: z.string().min(1).max(300).describe('Short title of the entry.'),
        description: z.string().max(10000).optional().describe('Details of the entry.'),
        status: z.enum(['open', 'monitoring', 'closed']).optional().describe('Status (default open).'),
        probability: z.number().int().min(1).max(5).optional().describe('How likely it is, 1 rare to 5 almost certain.'),
        impact: z.number().int().min(1).max(5).optional().describe('How much it matters, 1 minor to 5 severe.'),
        response: z.string().max(5000).optional().describe('The planned response or mitigation.'),
        due_on: z.string().optional().describe('Due date as YYYY-MM-DD.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: MUTATING,
    },
    async ({ kind, title, description, status, probability, impact, response, due_on, project_id }: { kind: 'risk' | 'assumption' | 'issue' | 'decision' | 'dependency'; title: string; description?: string; status?: 'open' | 'monitoring' | 'closed'; probability?: number; impact?: number; response?: string; due_on?: string; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const created = await api.createRaidEntry(resolved.projectId, { kind, title, description, status, probability, impact, response, dueOn: due_on });
        return { content: [{ type: 'text', text: `Added ${kind} #${created.number} to the register of ${resolved.project.name}: ${title}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not add the register entry: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'delete_work_item',
    {
      title: 'Delete a work item',
      description: 'Delete a work item and everything under it from a project plan: its sub-items, dependencies and assignments leave the plan and the plan is rescheduled. The deletion is recorded as one batch in the change history, so a project manager can restore it in Flow Relay. Contributors can delete only items they created. Confirm with the user before calling it.',
      inputSchema: z.object({
        ref: z.string().min(1).max(100).describe('Item key such as FR-12, or the item id.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: DESTRUCTIVE,
    },
    async ({ ref, project_id }: { ref: string; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        await api.deleteWorkItem(resolved.projectId, ref);
        return { content: [{ type: 'text', text: `Deleted ${ref} from ${resolved.project.name}. A project manager can restore it from the change history.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not delete the work item: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'decide_approval',
    {
      title: 'Decide an approval',
      description: 'Approve, reject or withdraw a change request listed by list_approvals. Approving applies the requested change to the plan as the approver. A request needs a second person: you cannot approve or reject a request you made, and only its author can withdraw it. Confirm with the user before approving.',
      inputSchema: z.object({
        approval_id: z.string().min(1).describe('Change request id from list_approvals.'),
        decision: z.enum(['approve', 'reject', 'withdraw']).describe('approve applies the change, reject refuses it, withdraw cancels your own request.'),
        note: z.string().max(1000).optional().describe('Why, shown to the other person.'),
        project_id: z.string().optional().describe('Project id from list_projects. Omit to use the active project.'),
      }),
      annotations: DESTRUCTIVE_ONCE,
    },
    async ({ approval_id, decision, note, project_id }: { approval_id: string; decision: 'approve' | 'reject' | 'withdraw'; note?: string; project_id?: string }) => {
      try {
        const resolved = await requireProject(project_id);
        const { status } = await api.decideApproval(resolved.projectId, approval_id, decision, note);
        return { content: [{ type: 'text', text: `Change request ${approval_id} in ${resolved.project.name} is now ${status}.` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Could not decide the change request: ${(err as Error).message}` }], isError: true };
      }
    },
  );

  server.registerPrompt(
    'handoff_for_branch',
    {
      title: 'Handoff for a branch',
      description: 'Generate a handoff limited to one git branch and present it.',
      argsSchema: z.object({ branch: z.string().describe('Branch name such as main or feature/login.') }),
    },
    ({ branch }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `Write a handoff for the branch "${branch}" of the active Flow Relay project. If several projects are accessible and none is active, choose one with list_projects and set_active_project first. Call list_filter_options and find every git source (github, gitlab, bitbucket, azure_devops) whose branches include "${branch}". Then call generate_handoff with filters that limit each of those sources to that branch. Present the finished handoff as Markdown and name the sources it covered. If no source carries the branch, say so and do not generate.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'onboard_me',
    {
      title: 'Onboard me to a project',
      description: 'Generate an onboarding brief tailored to a role and a focus area.',
      argsSchema: z.object({
        role: z.string().describe('The role of the person being onboarded, for example backend engineer.'),
        focus: z.string().optional().describe('The repository or feature area they will work on.'),
      }),
    },
    ({ role, focus }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `Onboard me to the active Flow Relay project as a ${role}${focus ? ` focused on ${focus}` : ''}. If several projects are accessible and none is active, choose one with list_projects and set_active_project first. Check list_insights for a recent onboarding brief first. If none fits, call generate_onboarding_brief with new_member_role "${role}"${focus ? ` and focus_area "${focus}"` : ''}. Present the brief as Markdown and end with the three things I should read first.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'weekly_status',
    {
      title: 'Weekly status',
      description: 'Summarize the week of the active project from its plan and its activity.',
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: 'Write a status update for the week of the active Flow Relay project. If several projects are accessible and none is active, choose one with list_projects and set_active_project first. Read list_work_items for the plan, list_raid for open risks and list_events for the last days of activity. Say what moved, what is blocked, what is at risk and what comes next, using item keys such as FR-12. Do not guess dates: take them from the plan. Keep it under 250 words.',
          },
        },
      ],
    }),
  );

  server.registerResource(
    'latest_handoff',
    new ResourceTemplate('flowrelay://projects/{project_id}/handoffs/latest', { list: undefined }),
    {
      title: 'Latest handoff',
      description: 'The latest active handoff of a project, rendered as Markdown.',
      mimeType: 'text/markdown',
    },
    async (uri, { project_id }) => {
      const { handoffs } = await api.listHandoffs('active', 1, String(project_id));
      const handoff = handoffs[0];
      if (!handoff) throw new Error(`No active handoff in project ${String(project_id)}.`);
      return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: handoff.markdown ?? `# ${handoff.title}\n\n${handoff.summary}\n` }] };
    },
  );

  server.registerResource(
    'job',
    new ResourceTemplate('flowrelay://jobs/{job_id}', { list: undefined }),
    {
      title: 'Generation job',
      description: 'The state of a generation started with wait set to false: pending, processing, failed with the reason, or the finished artifact as Markdown.',
      mimeType: 'text/markdown',
    },
    async (uri, { job_id }) => {
      const { job, result } = await api.getJob(String(job_id));
      return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: jobStateText(job, result) }] };
    },
  );

  registerAppViews(server, APP_HTML);

  return server;
}
