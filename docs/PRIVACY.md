# Security Context: Privacy Policy

Last updated: December 12, 2026

Security Context ("the app") is a Forge app for Jira and Confluence, built by Oscar Pichuman for the Atlassian Codegeist 2026 hackathon. This policy explains what data the app handles, where it goes, and how to remove it.

## Summary

- The app runs on Atlassian Forge. Its data is stored in Atlassian's infrastructure, in the site where it is installed, not on servers run by the developer.
- The only data sent outside Atlassian is public package and advisory identifiers, used to look up public vulnerability data.
- No personal data is sold, shared for advertising, or used for tracking or analytics.

## Data the app stores

This includes personal data: Atlassian account ids, and any personal details that appear in free text (acceptance reasons and excerpts). The app does not store names or email addresses; names are shown live from Atlassian.

Stored in Forge storage for your site:

- **Inventory set up by your admins:** service names, Jira project keys, owning team ids and names, the primary contact's Atlassian account id, and package names and versions.
- **Findings:** advisory ids, scores, priorities, due dates, linked Jira issue keys, and risk acceptances (who accepted, the reason given, and the end date). Reasons are free text and may mention people.
- **Prior-decision records:** titles, links and short excerpts of Confluence pages and Jira issues on your site that mention a tracked advisory or package, plus the AI-generated summary of them.
- **Audit log:** who changed what and when, by Atlassian account id. Service changes also record the primary contact's account id.
- **Settings:** SLA targets, the chosen Confluence space, and the account id used for background Teamwork Graph reads.

The app also writes to your site: it creates and comments on Jira issues, and publishes Confluence pages (the weekly digest, and an optional sample page).

## Data sent outside Atlassian

- **OSV.dev (api.osv.dev, operated by Google):** package ecosystem, name and version, and advisory ids. Used to find known vulnerabilities.
- **FIRST EPSS (api.first.org):** CVE ids. Used to get exploit-probability scores.
- **CISA (www.cisa.gov):** the public Known Exploited Vulnerabilities catalog is downloaded. Nothing about your site is sent.

None of these requests include user names, account ids, email addresses, issue content or page content.

## AI processing

- **Forge LLM:** when a scan finds Confluence pages or Jira issues that may record a past decision, the app sends their titles, status, dates and excerpts, the package, the service name, exposure and criticality, and the advisory ids, priorities and public summaries to Atlassian's Forge LLM service to classify them. No account ids are included; the excerpts are free text written by your users and may mention people. This runs on Atlassian's platform under Atlassian's terms.
- **Rovo:** if you use the app's Rovo agent or its tools, Rovo processes your questions and the app's answers under Atlassian's terms.

## Access and permissions

- The app reads only the data its Forge scopes allow.
- Rovo answers, the dashboard gadget and MCP tools only show services in Jira projects the asking user can browse.
- The developer cannot read your site's Forge storage.
- While a scan runs (at most 16 minutes), the account id of the person who started it is stored as the scan lock.
- The developer can see the app's operational logs in the Atlassian developer console. These may contain package names, counts and error messages, and are kept as long as Atlassian retains Forge logs.

## Retention and deletion

Every day, the app reports the account ids it stores to Atlassian's personal data reporting API. When an account has been closed, the app removes its id from service contacts, risk acceptances, the audit log and settings, replacing it with "closed account".


Data stays in Forge storage while the app is installed. Uninstalling the app removes its stored data according to Atlassian's Forge data-deletion process. Jira issues, comments and Confluence pages the app created stay on your site until you delete them.

## Your choices

- Site admins can edit or delete services, components and settings on the app's admin page.
- Uninstall the app to remove its stored data.
- Questions or requests: oscar.pichumanm@proton.me.

## Changes

Changes to this policy will be published at this address with a new date.
