# Flow Relay MCP Server

[![M8ven Verified](https://m8ven.ai/badge/mcp/flow-relay-flowrelay-mcp-server-15i3wg?variant=verified)](https://m8ven.ai/mcp/flow-relay-flowrelay-mcp-server-15i3wg)

Flow Relay MCP Server adds project-aware, multi-tenant Flow Relay tools to any MCP client that runs local stdio servers – editor agents (Cursor, Antigravity, Windsurf, VS Code), terminal agents (Claude Code, Gemini CLI, Codex) and desktop chat apps. Clients that support remote servers can skip the install and connect to `https://www.flowrelay.it/mcp` instead.

It connects to Flow Relay API v1 using an API key and supports:

- One project per API key (a personal project or an organization project). The key reaches only that project and the server selects it by itself.
- Every project of your account through the hosted server, which signs you in with OAuth.

## Package

- Name: @flowrelay/mcp-server
- Version: 1.12.0

## Supported Sources (52 Integrations)

Flow Relay MCP Server supports 52 integration sources across the entire engineering lifecycle:

- **Code & Version Control**: `github`, `gitlab`, `bitbucket`, `azure_devops` (support branch filtering)
- **CI/CD & Deployment**: `buildkite`, `circleci`, `vercel`, `netlify`, `render`, `railway`, `cloudflare_pages`, `heroku`
- **Issue Tracking & Project Management**: `linear`, `jira`, `clickup`, `monday_com`, `shortcut`, `asana`
- **Observability & Incidents**: `sentry`, `datadog`, `pagerduty`, `incident_io`, `grafana`, `alertmanager`, `new_relic`
- **Product Analytics**: `posthog`
- **Security & Code Quality**: `snyk`, `sonarqube`
- **Feature Flags & Infrastructure**: `launchdarkly`, `hcp_terraform`, `pulumi`
- **Meetings & Collaboration**: `fireflies`, `zoom`, `google_meet`, `microsoft_teams_meetings`, `fathom`, `google_calendar`, `miro`
- **Customer Support**: `intercom`, `zendesk`, `jira_service_management`
- **CRM**: `hubspot`, `salesforce`
- **Communication & Email**: `slack`, `discord`, `microsoft_teams`, `microsoft_outlook`, `gmail`
- **Documents & Design**: `notion`, `confluence`, `google_drive`, `figma`

## What Is Included

A connection lists only the tools and prompts its access allows: there are 40 tools in all and an API key with full access lists 38 of them (see [API Keys](#api-keys)). The server also offers up to 3 prompts, 2 resource templates (the latest handoff of a project and a generation job) and 6 interactive views for MCP Apps hosts, drawn in the Flow Relay Avorio and Sera palettes and following the host's light or dark theme. The ten data tools also return structured content. Every tool carries a `title` and the four MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`): the `list_*` and `get_*` tools, `discord_list_channels` and `ask_project` are read-only and idempotent, the `generate_*` tools (including `generate_plan_review`), `plan_whatif`, `apply_template`, `create_work_item`, `create_raid_entry` and `request_change` add something and are not idempotent (each call runs a generation, creates items or an entry or files a request), `link_evidence` adds a link and is idempotent (the same link twice leaves the item unchanged) and five tools carry `destructiveHint: true`, so clients can ask before they run: `delete_work_item` and `update_work_item` (idempotent: the deletion can be restored from the change history and the same values twice leave the item unchanged) and `resolve_suggestion`, `decide_approval` and `discord_send_message` (not idempotent: each call applies a change, decides a request or posts a message that cannot be taken back).

- `get_workspace_context`: Show the workspaces the connection reaches (how many personal projects, each organization by name with your role), how many projects it can open, the active project and your role in it.
- `list_projects`: List the project of the API key, or every accessible project (personal and organization) with an OAuth connection, with id, scope, role and the prefix of its work item keys.
- `set_active_project`: Choose the project that later tool calls use when `project_id` is omitted. Useful when an OAuth connection reaches several projects; the project of an API key is used automatically.
- `list_filter_options`: List selectable resources (projects/repos/channels/boards), branches, event types and priorities per source for a project. Call this before generating so handoff and insight filters use real values instead of guesses. Also reports whether Figma visual context is selectable (requires Global processing region).
- `list_handoffs`: List handoffs for the active project or across accessible projects. Filter by status (`active`, `archived` or `all`). Outputs server-rendered Markdown.
- `generate_handoff`: Generate an async handoff with automated polling until completion. Works on the project of the API key, the active project or an explicit `project_id`. Accepts per-source `filters` (`projects`, `eventTypes`, `branches`, `priorities`).
- `generate_correlation_insight`: Generate a cross-source correlation insight. Accepts per-source `filters`.
- `generate_onboarding_brief`: Generate an onboarding brief insight. Accepts per-source `filters`.
- `generate_architecture_insight`: Generate an architecture insight. Accepts per-source `filters`.
- `generate_release_notes`: Turn a project's merged work into release notes or a PR description (`style: 'release_notes' | 'pr_description'`). Accepts code source, repo and per-source `filters`.
- `ask_project`: Ask the project a question and get an answer grounded in its activity, with the sources it used. The agent searches the project, reads what it finds and cites every claim; a `tier` (`auto`, `quick`, `standard`, `deep`) sets the depth and a `thread_id` continues a conversation. Read-only.
- `list_digests`: Browse scheduled activity digests of a project, newest first. Reading is free.
- `list_insights`: List project AI insights by kind and status.
- `list_integrations`: List connected integrations in personal or project scope.
- `list_events`: Browse recent events in personal or project scope.
- `list_untracked_resources`: List event-producing resources not scoped to any project (useful for discovering unassigned activity). Listed only with an OAuth connection.
- `discord_list_channels`: List text channels in connected Discord servers.
- `discord_send_message`: Send a Discord message – plain text, or attach a rendered Markdown artifact (`last_handoff`, `last_correlation`, `last_onboarding`, `last_architecture` or `last_release_notes`) as a `.md` file.
- `list_my_work`: List the work items assigned to you across every project the connection reaches (open items plus those finished in the last 7 days) with status, progress and dates.
- `list_work_items`: List the tasks and milestones of a project plan with key, status, progress, dates and assignees. Filter by status or to your own items (`mine`); paginate with `cursor`.
- `get_work_item`: Read one work item by key (such as `FR-12`) or id: description, dates, assignees, dependencies, linked evidence and comment count.
- `create_work_item`: Create a task or milestone, optionally nested under a parent, with a duration (`3d`, `2w`, `4h`), a deadline and `assign_to_me`.
- `update_work_item`: Change status, progress, title, description, priority, the blocked flag, duration or deadline of an item.
- `list_suggestions`: List the pending suggestions of a project you can act on: status changes proposed from linked activity (an opened or merged pull request, a deploy), new items from meeting action items, dependencies from tracker links and activity suggested as evidence. Suggestions routed to you are marked; nothing changes until someone accepts one in Flow Relay.
- `link_evidence`: Attach an https link (pull request, commit, build, deploy, incident, document) to an item as evidence, with an optional title, kind and time.
- `list_raid`: Read the RAID register of a project: risks, assumptions, issues, decisions and dependencies with their score (probability times impact) and response. Filter by type and status; entries that are not closed by default.
- `get_earned_value`: Read the cost picture of a project plan at its status date – planned and actual cost, planned value, earned value, variances, SPI, CPI, TCPI and the estimates at completion – against a baseline. Project managers only, on plans that include costs.
- `get_portfolio`: Read the portfolio of an organization – every project you can open with its progress, forecast finish, next milestone, open risks and health (on track, at risk or off track, computed every night from the plan and the build, deploy and incident signals, or set by hand by a project manager) – to see which projects need attention. Business plan and above. Listed only with an OAuth connection.
- `get_forecast`: Forecast when a project plan finishes by simulating it thousands of times – the finish of the project and of each milestone as the dates by which half, four out of five and nineteen out of twenty of the runs are done, the chance of meeting the target or a deadline and the items most often on the critical path. Business plan and above.
- `plan_whatif`: Ask a what-if question about a plan in words (for example, what if the payment integration takes three weeks longer?): the model turns it into changes to the work and the scheduler computes the new finish dates. Nothing is saved.
- `list_automations`: List the automation rules of a plan as sentences, with how often they ran and how the last run went. Read only; the rules are changed in the app.
- `list_templates`: List the templates saved for a plan, with the id to give to `apply_template`.
- `apply_template`: Add a saved template to a plan, at the top level or under an item key. Project managers only.
- `list_approvals`: List the change requests of a plan: what was asked in plain language, who asked, who decided and what they said. Business plan and above, organization projects.
- `request_change`: Ask for a change to an item (status, progress, priority, blocked flag, duration or deadline) that a second person must approve. It only files the request; approving applies it. Business plan and above, organization projects.
- `resolve_suggestion`: Accept or dismiss one pending suggestion from `list_suggestions`. Accepting applies it to the plan as the user behind the connection.
- `create_raid_entry`: Add a risk, assumption, issue, decision or dependency to the register of a plan, with optional probability and impact from 1 to 5, response and due date.
- `delete_work_item`: Delete a work item and everything under it. One batch in the change history, so a project manager can restore it. Contributors can delete only items they created.
- `decide_approval`: Approve, reject or withdraw a change request from `list_approvals`. A request needs a second person; only its author can withdraw it.
- `generate_plan_review`: Write a status report for a project plan (progress, concerns, milestone outlook, suggested register entries, next steps) from numbers the scheduler computed and the last 14 days of linked activity. Returns Markdown.

Work item tools, `resolve_suggestion`, `create_raid_entry`, `delete_work_item`, `decide_approval`, `list_raid`, `get_earned_value`, `get_portfolio`, `get_forecast`, `list_automations`, `list_templates`, `apply_template`, `list_approvals` and `request_change` read or change the plan without running a model. Dates are wall-clock times in the plan time zone (`YYYY-MM-DDTHH:mm`), which every reply names. Contributors can create items when the project allows it, assign only themselves and update the items assigned to them or created by them; schedule changes may need a project manager. A commit message, branch name or pull request title that mentions an item key (`FR-12`) is linked to that item as evidence. Items mirrored from Jira, Linear or GitHub Issues also answer to the key the tracker gave them (`PAY-123`, `acme/web#42`).

### Prompts and resources

`handoff_for_branch` and `onboard_me` generate a document, so they are listed only when the connection can run AI. The resource templates are always there.

- `handoff_for_branch` (argument `branch`): finds the git sources that carry the branch and generates a handoff limited to it.
- `onboard_me` (arguments `role`, optional `focus`): reads the existing insights first and generates an onboarding brief only when none fits.
- `weekly_status`: writes a short status update from the plan, the register and the last days of activity.
- Resource template `flowrelay://projects/{project_id}/handoffs/latest`: the latest active handoff of a project as Markdown.
- Resource template `flowrelay://jobs/{job_id}`: the state of a generation started with `wait: false` and the finished document.

### Filter Dimensions

When calling `generate_handoff`, insight tools or `generate_release_notes`, per-source `filters` accept:

- `projects`: Resource ids from `list_filter_options[source].projects` (repos, channels, boards, spaces, services, sites, projects).
- `eventTypes`: Event-type values from `list_filter_options` (e.g. `push`, `issue_created`, `workflow_job`).
- `branches`: Git branch names (`main`, `develop`) – git sources only (`github`, `gitlab`, `bitbucket`, `azure_devops`).
- `priorities`: Priority values – supported on `github` (security alerts), `jira`, `jira_service_management`, `linear`, `sentry`, `pagerduty`, `incident_io`, `clickup`, `zendesk`, `snyk`, `grafana`, `alertmanager`, `new_relic`, `hubspot` and `salesforce`.

## API Keys

An API key belongs to one project. Create one for each project you want to connect at https://www.flowrelay.it/settings#api-keys (Settings > API keys):

1. Pick the project. The server uses it automatically, so there is no project id to configure and no `set_active_project` call to make.
2. Pick the permissions: full access, read and write without AI, or read only. The server lists only what they allow (see the table below).
3. Pick when the key expires, then copy it. Flow Relay shows it once.

To work on two projects from one client, add the server twice under two names, each with its own key, or connect to `https://www.flowrelay.it/mcp` with OAuth, which reaches every project you can open. `list_untracked_resources` and `get_portfolio` read account-level data, so only an OAuth connection lists them.

At start-up the server asks Flow Relay what the key can do and leaves out everything else:

| Access | Tools | Prompts | Left out |
| --- | --- | --- | --- |
| OAuth with every permission (hosted server) | 40 | 3 | Nothing |
| API key, full access | 38 | 3 | `list_untracked_resources` and `get_portfolio` |
| API key, read and write without AI | 30 | 1 | Also the tools that run a model (`generate_*`, `ask_project`, `plan_whatif`) and the prompts that call them (`handoff_for_branch`, `onboard_me`) |
| API key, read only | 20 | 1 | Also every tool that changes something |

If Flow Relay does not answer within 5 seconds, the server starts with the 38 tools of a full-access key and writes the reason to its log. Flow Relay still refuses what the key cannot do. The list is read once: restart the server after you change the key.

Keys created before keys were scoped to a project no longer work. Every tool then answers: `This API key is no longer supported. API keys are now scoped to one project. Create a new key in Settings > API keys: https://www.flowrelay.it/settings#api-keys`. Create a new key and replace the old one in `FLOWRELAY_API_KEY`.

## Environment Variables

Required:

- `FLOWRELAY_API_KEY`: Your Flow Relay API key (`fr_...`), created for the project you want to use.

Optional:

- `FLOWRELAY_PROJECT_ID`: Not needed with a project API key. If you still set it, it must be the project of the key.
- `FLOWRELAY_BASE_URL`: Base URL of the Flow Relay API (defaults to `https://www.flowrelay.it`).

## Quick Start

Add this to the MCP config file of your client (the `mcpServers` block most clients read; VS Code uses `servers` in `.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "flowrelay": {
      "command": "npx",
      "args": ["-y", "@flowrelay/mcp-server"],
      "env": {
        "FLOWRELAY_API_KEY": "fr_your_api_key_here"
      }
    }
  }
}
```

## Plugins and one-click install

Assistants that load plugins can install Flow Relay without editing a config file. One plugin source covers all of them:

- ChatGPT and Codex
- Claude (Claude Code, chat and Desktop)
- Cursor
- VS Code and GitHub Copilot
- Antigravity
- Gemini CLI
- Mistral Vibe

The plugin is at https://github.com/flow-relay/flowrelay-agent-plugin with the install steps for each client. The MCP documentation at https://www.flowrelay.it/docs/mcp covers the hosted server and the setup of every other MCP client. Cline installs from [llms-install.md](llms-install.md).

## Project Selection

- With an API key, or with any connection that reaches exactly one project, that project is used automatically.
- With an OAuth connection that reaches several projects, choose one with `set_active_project` or pass `project_id` on each call.
- `generate_correlation_insight`, `generate_onboarding_brief`, `generate_architecture_insight`, `generate_release_notes`, `list_insights` and `list_digests` always take `project_id`; `list_projects` returns it.
- An API key cannot reach another project: a different `project_id` is refused.

Recommended flow:

1. Call `get_workspace_context`
2. With several projects, call `list_projects` and `set_active_project`
3. Call `list_filter_options` to inspect selectable resources
4. Run handoff, insight, Q&A and query tools in the selected scope

## Local Development

From this folder:

```bash
npm install
npm run build
npm test
```

`npm test` runs the suite in `tests/` with Node's built-in runner: it drives the server through an in-memory MCP client against a stub Flow Relay API, so it needs no API key and no network.

Create a tarball package:

```bash
npm pack
```

## Troubleshooting

- Error: Missing `FLOWRELAY_API_KEY`
  - Set `FLOWRELAY_API_KEY` in your MCP client configuration.
- Project not found or inaccessible
  - Run `list_projects` and use one of the returned IDs. An API key returns only its own project.
- No events or handoffs returned
  - Verify active scope and data availability in that scope.
- `This API key is no longer supported. ...`
  - The key was created before keys were scoped to one project. Create a new one at https://www.flowrelay.it/settings#api-keys and update `FLOWRELAY_API_KEY`.
- The key is not valid, was revoked or has expired
  - Create a new one at the same address and update `FLOWRELAY_API_KEY`.
- `This API key is scoped to one project and ...`
  - The call names another project. Use a key created for that project or the hosted server with OAuth.
- A tool is not in the list, or a message names a missing permission
  - The key was created as read only or without AI. Create one with more access and restart the server. `list_untracked_resources` and `get_portfolio` need the hosted server with OAuth.
- `Could not check what this API key can do: ...` in the server log
  - The server could not read the access of the key at start-up and listed the 38 tools of a full-access key. The rest of the line says why.
- Too many requests
  - Wait a minute and retry.
- `Could not reach Flow Relay at ...` or `did not answer within 30 seconds`
  - Check the network and `FLOWRELAY_BASE_URL` (default `https://www.flowrelay.it`).

## Related Docs

- Documentation & Platform: https://www.flowrelay.it
- MCP Documentation: https://www.flowrelay.it/docs/mcp

## License

Copyright © 2026 Adriano Sorbello ([@atrisorb](https://github.com/atrisorb)). All rights reserved.

Distributed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). See [LICENSE](LICENSE) for more information.
