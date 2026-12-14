# Codegeist 2026 submission: Security Context

Text to paste into the Devpost form.

---

## Devpost fields

**Project name:** Security Context

**Elevator pitch (short tagline):**
Know if your services are exposed to a CVE, who owns the fix, what is overdue, and what your team already decided, inside Jira, Confluence and Rovo.

**Category:** Apps for Software Teams

**Bonus prize:** Best Agents

**Installation link:** the link in the README "Install" section (product=jira&product=confluence).

**Repository:** https://github.com/ShellOfTheEgg/Security-Context

**Configuration instructions:** README, section "Judge walkthrough (about 15 minutes)". Paste the link to it, or the section itself if the form asks for text.

**Built with:** forge, typescript, react, ui-kit, rovo, rovo-mcp, forge-llm, teamwork-graph, jira, confluence, osv, epss, cisa-kev

---

### Inspiration

When a new vulnerability hits the news, a software team rarely struggles to find the CVE. The hard part is everything around it. Which of our services use the package? Who owns them? How urgent is it for an internal tool compared to a public API? And did someone already look at this six months ago and decide to accept the risk, mitigate it, or fix it?

That context is usually spread across a spreadsheet, a Confluence decision log, old Jira tickets and people's memory. Teams end up re-triaging the same advisories, raising duplicate tickets, or missing a decision that expired quietly. We wanted the context to come to the team, in the tools they already use.

### What it does

Security Context connects a service inventory to public vulnerability data and to the decisions your team has already recorded in Jira and Confluence.

- **Daily scan.** For every registered service, the app checks its packages against OSV.dev, adds the probability of exploitation (FIRST EPSS) and known exploitation (CISA KEV), and sets a priority from P1 to P4. The priority is deterministic and every issue lists the reasons: CVSS score, the service's exposure and criticality, and the exploitation signals.
- **One Jira issue per upgrade.** Instead of one ticket per CVE, the app raises one issue per affected package with the version that fixes all of its advisories. The issue is assigned to the owning team's primary contact, has an SLA due date, and is updated as advisories change priority, appear, or get fixed.
- **Prior decisions.** Before raising an issue, the app searches Confluence and Jira for pages and issues that mention the advisory or package. An AI step classifies each record (risk accepted, mitigated, fixed, not affected, unrelated) and recommends whether to fix, follow the earlier decision, or review it. The answer is validated against the records it was given, so it cannot invent a source.
- **Risk acceptance with expiry.** The owning team or a Jira admin can accept a risk for up to 90 days with a reason, from the admin page, the Jira issue panel, Rovo or MCP. The issue's priority and due date follow, and when the acceptance ends the SLA clock restarts. Every decision is audited and commented on the issue.
- **Ownership from Teamwork Graph.** Each service maps to an Atlassian team. Team membership decides who may accept a risk, and unassigned issues list the team's members.
- **Rovo agent and MCP tools.** Ask "Are we exposed to CVE-2021-44228?", "What is overdue right now?", or accept a risk in conversation. The same three tools are exposed through a `rovo:mcp` server.
- **Weekly Confluence digest, issue panel and dashboard gadget.** A weekly page with overdue items, findings by team, acceptances ending soon and the week's decisions; context and an Accept button on every issue the app raised; and a Jira dashboard gadget with counts by priority and team.

Everything except the Rovo agent and MCP works on sites without Rovo.

### How we built it

Security Context is a single Forge app installed in both Jira and Confluence, written in TypeScript on the Node.js 24 runtime.

- **Storage:** Forge custom entities with indexes for services, components and findings, and Forge KVS for settings, the audit log and prior-decision records.
- **Scan pipeline:** a scheduled trigger and a "Run scan now" button both push to a Forge queue. The consumer has a 15-minute limit, which leaves room for the outside calls (OSV, EPSS, KEV), the searches and the AI step. A lock in storage keeps two scans from running at once.
- **Priority:** a pure function over CVSS, EPSS, KEV, exposure and criticality, with unit tests for each rule. We kept AI out of this on purpose, so the same input always gives the same priority.
- **Prior decisions:** CQL and JQL phrase searches, then the relevant paragraphs of each page (not just the search excerpt), sent to Forge LLM (Claude Haiku) with a strict JSON contract. The reply is parsed and checked against the candidate ids and allowed values. If anything fails, the issue lists the records as "automatic review unavailable" instead of guessing.
- **Rovo:** a `rovo:agent` with three `rovo:action` modules backed by Forge functions. The actions return structured data and Rovo writes the prose, so there are no extra AI calls. `accept-risk` is a CREATE action, so Rovo asks for confirmation, and the function checks the caller's team membership or admin rights itself.
- **MCP:** a `rovo:mcp` module exposing the same three actions as tools.
- **Teamwork Graph:** team options linked to a Jira project, team membership for permission checks, and member lists for unassigned issues.
- **UI:** UI Kit for the Jira admin page, the issue panel (`jira:issueContext`) and the dashboard gadget, which has its own settings form.
- **Privacy:** the app reports the account ids it stores to Atlassian's personal data reporting API every day and removes closed accounts from its data.
- **Quality:** 140 unit tests (vitest), strict TypeScript, and `forge lint` on every change; deployed to a production environment and tested from the installation link on a clean site with no Rovo.

### Challenges we ran into

- **Time limits.** A UI call gets 25 seconds, and a scan with outside calls, searches and an AI step takes longer. Moving the scan to a Forge queue consumer fixed it, and the admin page now reports progress through the audit log.
- **The AI only saw the search excerpt.** Confluence search returns the top of the page, and on a decision log that is usually about something else. The AI said "no decision found" for a page that clearly accepted the risk. We now fetch each page and keep only the paragraphs that mention the advisory or package.
- **Trusting AI output in an unattended job.** Nobody reviews the AI's answer before it lands in a Jira issue, so the reply is validated strictly: unknown or repeated sources are dropped, values must come from fixed lists, and a recommendation to "follow the prior decision" is downgraded when no record is relevant.
- **Permissions across four entry points.** The admin page, the issue panel, Rovo and MCP all accept risks. Each one re-checks the caller on the server, and Rovo, MCP and the gadget only show services in projects the caller can browse. If that check fails they show nothing, instead of falling back to the app's own access.
- **Clean-site surprises.** Installing from the link on a brand-new site found two bugs our development site hid: new Confluence spaces use a different space type, and the dashboard gadget needs to be saved once before it renders. Both are fixed and covered in the instructions.

### Accomplishments that we're proud of

- The prior-decisions step works on real pages: on the sample data it finds the decision log, recognises that the risk was accepted for only one of the five lodash advisories, and recommends a review instead of blindly following it.
- Priority is explainable. Every issue says why it is P1 or P3, and the same rules are documented in the README.
- One app covers the whole loop: inventory, scan, issue, prior decision, acceptance with expiry, weekly digest and audit trail, plus Rovo, MCP, a panel and a gadget on top of the same data.
- It handles personal data properly: account ids only, daily closed-account reporting, and a published privacy policy.

### What we learned

- Forge's building blocks (queues, scheduled triggers, custom entities, Forge LLM) are enough to run a real background pipeline without any external infrastructure besides the public data sources.
- AI is most useful in the narrow places where reading is the bottleneck. Here that means reading past decisions; priority stays deterministic.
- An agent is only as good as the actions behind it. Returning structured, permission-filtered data from the actions made Rovo's answers accurate without extra prompt work.
- Testing from the installation link on a clean site is worth it. It found problems no amount of testing on a development site would have.

### What's next for Security Context

- Import the inventory from repository manifests (package.json, pom.xml, requirements.txt) in Bitbucket or GitHub instead of entering it by hand.
- Cache advisory details between scans, so very large inventories stay within Forge's request limits.
- Set Jira's own Priority field, and raise a new issue when an advisory appears for a component whose issue was closed.
- Link services to Compass components where teams already use Compass.

---

### Technology requirement (how the app uses Forge)

Security Context is built entirely on Atlassian Forge and runs on the Forge platform. It uses:

- `rovo:agent` (Security Context Agent) and three `rovo:action` modules: `get-security-context`, `list-open-risks` and `accept-risk`;
- `rovo:mcp`, exposing the same three actions as MCP tools;
- `jira:adminPage`, `jira:issueContext` and `jira:dashboardGadget`, built with UI Kit;
- `scheduledTrigger` (daily scan, weekly digest), `consumer` with a Forge queue, Forge custom entities, Forge KVS, and Forge LLM;
- Teamwork Graph APIs for teams and membership, and the Jira and Confluence REST APIs.

The only calls outside Atlassian go to the public vulnerability sources OSV.dev, FIRST EPSS and CISA KEV, declared as egress in the manifest.

### Bonus prize write-up: Best Agents

Security Context ships a Rovo agent that answers security questions from live, permission-filtered data and can act on the answer.

- **Three actions, read and write.**
  - `get-security-context` answers "are we exposed to X?" with the affected services, the owning team and primary contact, the open advisories with priority and due date, the Jira issue, and prior decisions found in Confluence and Jira.
  - `list-open-risks` lists what is overdue or open, filtered by service, team or priority.
  - `accept-risk` records a risk acceptance with a reason and an expiry.
- **Safe writes.** `accept-risk` is a CREATE action, so Rovo asks the user to confirm. The function then checks the caller's membership of the owning team in Teamwork Graph, or Jira admin rights, before writing. Every acceptance is audited and commented on the Jira issue.
- **Answers only what the user may see.** The actions run per user: they only include services in Jira projects the caller can browse, and the prior-decision search runs as the caller.
- **Grounded answers.** The actions return structured data, and Rovo writes the prose from it, so answers quote real issue keys, due dates and decision records.
- **The same tools over MCP.** A `rovo:mcp` module exposes the three actions to MCP clients and to Rovo Studio agents.
- **An agentic step in the background as well.** In the daily pipeline, a Forge LLM step reads past decisions and recommends fix, follow or review, with its output validated against the records it was given.
