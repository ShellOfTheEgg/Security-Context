// Security Context dashboard gadget: open advisories, overdue, by team, and acceptances ending soon.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { DynamicTable, Inline, Link, Lozenge, Stack, Strong, Text, useProductContext } from '@forge/react';
import type { dashboardSummary } from '../gadget/resolver';
import { call, ErrorBanner, PRIORITY_LOOK } from './shared';

type Summary = ReturnType<typeof dashboardSummary>;
const head = (...labels: string[]) => ({ cells: labels.map((l) => ({ key: l, content: l })) });

function App() {
  const context = useProductContext();
  const config = (context?.extension as { gadgetConfiguration?: { team?: string; service?: string } } | undefined)?.gadgetConfiguration;
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!context) return;
    call<Summary>('getSummary', { team: config?.team ?? null, service: config?.service ?? null })
      .then(setSummary)
      .catch((e) => setError(String(e.message ?? e)));
  }, [context, config?.team, config?.service]);

  if (error) return <ErrorBanner error={error} />;
  if (!summary) return <Text>Loading...</Text>;
  const s = summary;
  const scope = [config?.team, config?.service].filter(Boolean).join(', ');

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text>
          <Strong>{s.open}</Strong> open advisories{scope ? ` (${scope})` : ''}
        </Text>
        <Lozenge appearance={s.overdue ? 'removed' : 'success'}>{s.overdue ? `${s.overdue} overdue` : 'nothing overdue'}</Lozenge>
        <Text>{s.accepted} with an accepted risk</Text>
      </Inline>
      <Inline space="space.100">
        {(['P1', 'P2', 'P3', 'P4'] as const).map((p) => (
          <Lozenge key={p} appearance={PRIORITY_LOOK[p]}>
            {p}: {s.byPriority[p]}
          </Lozenge>
        ))}
      </Inline>

      {s.overdueTop.length > 0 && (
        <Stack space="space.050">
          <Strong>Most urgent overdue</Strong>
          <DynamicTable
            head={head('Priority', 'Advisory', 'Package', 'Service', 'Issue')}
            rows={s.overdueTop.map((i) => ({
              key: i.id,
              cells: [
                { key: 'p', content: <Lozenge appearance={PRIORITY_LOOK[i.priority]}>{i.priority}</Lozenge> },
                { key: 'a', content: <Link href={i.url} openNewTab>{i.cve ?? i.advisory}</Link> },
                { key: 'k', content: i.package },
                { key: 's', content: i.service },
                { key: 'i', content: i.jiraIssue ? <Link href={`/browse/${i.jiraIssue}`}>{i.jiraIssue}</Link> : '-' },
              ],
            }))}
          />
        </Stack>
      )}

      {s.teams.length > 0 && (
        <DynamicTable
          head={head('Team', 'Open', 'P1', 'P2', 'Overdue', 'Accepted')}
          rows={s.teams.map((t) => ({
            key: t.team,
            cells: [t.team, t.open, t.P1, t.P2, t.overdue, t.accepted].map((v, n) => ({ key: String(n), content: String(v) })),
          }))}
        />
      )}

      {s.endingSoon.length > 0 && (
        <Stack space="space.050">
          <Strong>Risk acceptances ending within 14 days</Strong>
          {s.endingSoon.map((i) => (
            <Text key={i.id}>
              {i.riskAccepted!.until}: {i.cve ?? i.advisory} in {i.service}
            </Text>
          ))}
        </Stack>
      )}

      <Text>Last scan: {s.lastScan}. Only services in Jira projects you can browse are counted.</Text>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
