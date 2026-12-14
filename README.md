# Security Context

A Forge app for Jira and Confluence that tells software teams whether their services are exposed to known vulnerabilities, who owns the fix, what is overdue, and what was already decided. Built for Atlassian Codegeist 2026 (Apps for Software Teams).

When a new advisory affects a package your services use, the hard part is not finding the CVE. It is the context around it: which service is affected, who owns it, how urgent it is for that service, and whether someone already decided to accept or mitigate it. Security Context brings that together in Jira and Confluence:

- **Daily scan.** For every service you register, the app checks its packages against OSV.dev, adds exploit probability (FIRST EPSS) and known exploitation (CISA KEV), and sets a priority (P1 to P4) with the reasons written out.
- **One Jira issue per upgrade.** It raises one issue per affected package with the upgrade that fixes it, assigned to the owning team's primary contact, with an SLA due date. As advisories change it re-prioritizes and comments, and it tells the team when every advisory is fixed so the issue can be closed.
- **Prior decisions.** Before raising an issue, it searches Confluence and Jira for pages and issues that mention the advisory or package. An AI step (Forge LLM) classifies each one (accepted, mitigated, fixed, not affected) and recommends whether to fix, follow the prior decision, or review.
- **Risk acceptance with expiry.** The owning team or a Jira admin can accept a risk for up to 90 days with a reason. The issue's priority and due date follow, and when the acceptance ends the SLA starts again.
- **Ownership from Teamwork Graph.** Each service maps to a team; the owners and their members come from Teamwork Graph.
- **Weekly Confluence digest.** Overdue items, open findings by team, risk acceptances ending soon, and an export of the week's decisions from the audit log.
- **Rovo agent and MCP tools.** Ask "Are we exposed to CVE-2021-44228?", "What is overdue right now?", or accept a risk in conversation. The same three tools are exposed over MCP.
- **Issue panel and dashboard gadget.** Context and an Accept risk button on each issue; a Jira dashboard gadget with counts by priority and team.

Everything except the Rovo agent and MCP works on sites without Rovo.

## Install

**Installation link:** [Install Security Context](https://developer.atlassian.com/console/install/54068400-4f89-40ca-976a-3d4221511df5?signature=AYABeIFzO1tqZVyxZR2m%2Bm6UArgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBj8wfj5Q6rdxaDSfjZiuIgwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFqfb4BLXdOdZCVAUAIBEIA7xTT%2F8ApJP16PLX7MH%2BhdzHP6P0ry37prVbpmAM6n%2Fkjyr0NBkHBhIO2xxna6zEqEcT%2FCIS2LlGZD1lAAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHXK4FeKFrPR2ItuvFWDIFOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMgCEUZ5JObqx%2FV5m4AgEQgDvY1WzmsvA%2BvJsC1HM2I%2BJvqCFEBXSelJs11CEGt%2F9Fk0d8IOE2ToQkLoEzOSQfnrEPV0Wovft8uf30WQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARYPJ67Ai2xxG8etJUHH%2BLAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAx%2BP%2B%2B5XqdWugBDRLQCARCAO%2BtycrbCJmeAFRBfklmtdrASw1RixICfZOsuB5DF34wKLJ5NpUNlnwesaAQ0h%2Fl7SQXbIJoc%2FPmXzI%2FfAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPD1FOIXpRC6oyccI736SqH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIGawpXnIlu3bcNRQlajz1zYofbnoAfWRgHzvt%2FsTnBUoIkwwWgItNtb%2FSY95LCvUkVD2%2BDl8zowkpiTqaizLpZEZs%3D&product=jira&product=confluence)

**Requirements:**

- An Atlassian Cloud site with **Jira and Confluence**, and you are a site admin.
- At least **one Jira project** (any template) and **one Confluence space**.
- **Rovo** is optional. It is only needed for the Rovo agent and the MCP tools.

**Install into both products.** Open the link, choose your site and **Jira**, and install. Then open the same link again, choose the same site and **Confluence**, and install. The app needs both: without the Confluence install it cannot search Confluence or publish the digest.

## Judge walkthrough (about 15 minutes)

The steps below use built-in sample data, so you do not need to know any packages or versions. They were tested on a new site without Rovo.

### 1. Prepare the site (skip if you already have a Jira project and a Confluence space)

1. **Jira project.** Open `https://<your-site>.atlassian.net/jira/projects`, click **Create project**, choose **Software development** then **Kanban**, then **Use template**, and choose **Team-managed** if asked. Name it `Security`, key `SEC`, then create it.
2. **Confluence space.** Open `https://<your-site>.atlassian.net/wiki`, click **+ Create** then **Space**, and choose a blank or knowledge-base space. Name it `Security`, then create it.

### 2. Open the app's admin page

In Jira, click the **gear icon** (top right), then **Apps**. On that page, find the heading **Apps** in the **left sidebar** and click **Security Context** under it. Ignore the "App management has moved" notice in the middle of the page.

The page has five tabs: **Findings, Services, Components, Settings, Audit log**.

### 3. Choose the digest space

On the **Settings** tab, under **Weekly digest**, choose your Confluence space, then click **Save settings** at the bottom.

### 4. Load the sample data

1. On the **Services** tab, click **Load sample data**.
2. In **Jira project for the sample issues**, choose your project. Leave **Owning team** empty, or pick one of your teams.
3. Click **Load sample data**.

This adds two sample services with six real package versions that have known advisories: log4j-core 2.14.1, lodash 4.17.15, express 4.17.1, axios 0.21.1, minimist 1.2.5 and PyYAML 5.3.1. It also creates a sample decision page in your Confluence space, and a scan starts about a minute later.

### 5. See the results (about 2 minutes later)

- **Audit log tab.** Click **Refresh** until you see `scan.completed`.
- **Findings tab.** Click **Refresh** if it is still empty. About 40 open advisories, overdue first, each with its priority, due date and Jira issue.
- **Your Jira project.** Up to 6 new issues, such as "[P1] Upgrade lodash 4.17.15 to 4.18.0 in Checkout API (sample) (5 advisories)". Open the **lodash** issue:
  - The description explains the priority of each advisory.
  - Its **Prior decisions** section finds the sample Confluence page and classifies it as **risk accepted**. In our tests it noted that the page covers only one of the five advisories and recommended **review**; the AI's wording can vary.

### 6. Accept a risk from the issue

On the lodash issue, scroll the right-hand column to the bottom. Under **Apps**, click **Security Context** to open the panel. Click **Accept risk** on one advisory, enter a reason of at least 10 characters, keep the date, and save.

The line turns green ("accepted until ..."), and a comment appears on the issue. The accepted advisory stops counting toward the issue's priority and due date.

### 7. Publish the weekly digest

On the admin page, **Settings** tab, click **Publish digest now**, then **Open the digest page**. The page shows a summary, overdue items, open findings by team, risk acceptances (including yours), and this week's decisions from the audit log.

### 8. Add the dashboard gadget

1. Open `https://<your-site>.atlassian.net/jira/dashboards`, click **Create dashboard**, and save it.
2. Click **Add gadget**, search for `Security Context`, and add it.
3. Jira shows "This gadget hasn't been configured yet". Click **Edit** at the top of the dashboard. In the gadget's form, leave **Team** and **Service** on "All", click **Save**, then click **Done**.

The gadget shows open advisories by priority and team, the overdue count, and acceptances ending within 14 days.

### 9. Rovo agent (only on sites with Rovo)

1. In Rovo chat, open the agent list and choose **Security Context Agent**.
2. Try:
   - "Are we exposed to CVE-2021-44228?" It lists the affected services, the owner, the open advisories with due dates, the Jira issue, and the prior decisions.
   - "What is overdue right now?"
   - "Accept the risk of CVE-2021-45046 in log4j-core for 14 days because the vulnerable lookup is disabled in our configuration." Rovo asks you to confirm before anything is recorded.

Rovo answers only about services in Jira projects you can browse.

**MCP:** the same three tools (`get-security-context`, `list-open-risks`, `accept-risk`) are exposed through the app's `rovo:mcp` module. In Rovo Studio, create an agent, then **Tools > Add tools > Connected apps > Security Context**. Access from external MCP clients depends on Atlassian enabling it for the site (Preview).

### Using your own services instead of samples

- **Services tab:** **Add service**. Give it a name, the Jira project, the owning team (from Teamwork Graph), an optional primary contact from that team, and the exposure and criticality.
- **Components tab:** add the packages each service uses (ecosystem, name, version).
- **Run a scan:** **Audit log** tab, then **Run scan now**. The scan also runs automatically once a day.

## How priority works

Priority is deterministic, and every issue lists its reasons. No AI is involved in setting it.

1. **Adjusted score.** Start from the CVSS base score (5.0 is assumed if none is published). Multiply it by the service's exposure (public 1.0, external 0.85, internal 0.75) and criticality (critical 1.0, high 0.9, medium 0.8, low 0.7).
2. **Score to priority.** 8 or more is P1, 6 or more is P2, 3.5 or more is P3, anything lower is P4.
3. **Known exploitation.** If the advisory is listed in CISA KEV, it is P1.
4. **Likely exploitation.** Otherwise, an EPSS of 10% or more raises the priority one level.
5. **No issue for negligible risk.** P4 advisories with EPSS under 1% and no KEV listing are recorded but do not get an issue.

The default resolution SLAs are P1 2 days, P2 7 days, P3 30 days and P4 90 days. You can change them in **Settings**, including per team.

## AI use and cost

- **Forge LLM (Claude Haiku), only in the prior-decisions step:**
  - **When it runs:** once per new issue, and again when new related records appear for an existing issue; only for P1 to P3 issues where the search found at least one page or issue.
  - **What it sends:** titles and the relevant paragraphs of up to 5 Confluence pages and 5 Jira issues, plus the package, the service profile, and the advisory ids and summaries. No account ids are sent; the excerpts are free text written by your users and may mention people.
  - **Checking the reply:** the answer is validated against the records it was given, so it cannot cite a source that does not exist. If the call fails, the issue lists the records with "automatic review unavailable" instead of guessing.
  - **Cost:** a typical call uses 1,200 to 1,800 tokens, a fraction of a cent.
- **Rovo** writes its answers from the structured data the app's actions return. The app makes no extra AI calls for them.

## Permissions and privacy

- **Admin page:** every change made on it requires a Jira administrator.
- **Accepting a risk** requires membership of the service's owning team (checked in Teamwork Graph) or Jira admin rights, whether from the admin page, the issue panel, Rovo or MCP. Every acceptance and revocation is audited and commented on the issue.
- **Rovo, MCP and the dashboard gadget** only show services in Jira projects the viewer can browse.
- **Stored data** stays in Forge storage on your site. The app stores account ids but no names or emails (free text such as acceptance reasons can still mention people), and it reports stored account ids to Atlassian's personal data reporting API daily, removing closed accounts.
- **Outside Atlassian,** the app only calls OSV.dev, api.first.org and cisa.gov, sending package names, versions and advisory ids. See the [Privacy Policy](docs/PRIVACY.md).

## Known limitations

- **Manual inventory.** Packages are entered on the admin page or loaded as samples. Reading manifests from repositories is not implemented.
- **Background search runs as the app.** The prior-decision search for new issues runs as the app, so an issue's "Prior decisions" section can mention a Confluence page that some readers of the issue cannot open. The Rovo agent searches as the asking user.
- **Up to 10 new issues per scan;** the rest are raised on the next scan. An issue lists at most 25 advisories; the rest are on the admin page.
- **The digest covers every service.** Anyone who can read the chosen Confluence space sees all findings and acceptance reasons, so choose a space with matching restrictions.
- **No advisory cache.** Each scan fetches every advisory's details from OSV again; very large inventories (thousands of advisories) could reach Forge's outbound request limits.
- **Closed issues.** If a team closes an issue and a new advisory for the same component appears, the app comments on the closed issue rather than raising a new one.
- **Size limits:**
  - the space picker lists the first 100 spaces;
  - the digest tables show up to 50 rows, and up to 100 decisions.
- **Jira's own Priority field is not changed.** The app's priority is in the issue title and a `priority-pN` label.
- **External MCP access is a Preview feature** that Atlassian controls per site.
- **Changing advisory data.** OSV data changes daily, so the exact number of sample advisories can vary.

## Development

```bash
cd app
npm install
npm run typecheck
npm test             # vitest, 140 tests
forge lint
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net -p Jira
forge install -e development --site <your-site>.atlassian.net -p Confluence
```

**Stack:** Forge (Node.js 24, TypeScript), UI Kit, Forge KVS and custom entities, Forge LLM, Rovo agent and actions, `rovo:mcp`, Teamwork Graph, and the Jira and Confluence REST APIs.

## Data sources and credits

- Vulnerability data: [OSV.dev](https://osv.dev), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by its contributors.
- Exploit probability: [EPSS](https://www.first.org/epss) by FIRST.org.
- Known exploited vulnerabilities: the [CISA KEV catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog).

Third-party data may be incomplete or wrong. Priorities, due dates and AI summaries help with decisions; they are not security advice.

## Privacy Policy

What the app stores, what it sends outside Atlassian, and how to remove it: [docs/PRIVACY.md](docs/PRIVACY.md).

## Terms of Service

The terms for installing and using the app: [docs/TERMS.md](docs/TERMS.md). In short, the app is free, provided "as is" with no warranty, and the developer is not liable for damages from its use.

## Trademarks

Security Context is an independent project. It is not affiliated with or endorsed by Atlassian. Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian.

## Contact

Oscar Pichuman: oscar.pichumanm@proton.me

## Copyright

Copyright 2026 Oscar Pichuman. All rights reserved.
