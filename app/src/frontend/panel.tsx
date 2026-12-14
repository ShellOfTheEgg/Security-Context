// Security Context panel on Jira issues raised by the app: advisories, ownership, prior decisions, accept and revoke.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Inline, Link, Lozenge, ModalTransition, Stack, Strong, Text, Tooltip, User } from '@forge/react';
import { AcceptModal, call, ErrorBanner, FindingRow, PRIORITY_LOOK } from './shared';

type Panel =
  | { tracked: false }
  | {
      tracked: true;
      service: { name: string; team: string | null; contactAccountId: string | null };
      rows: FindingRow[];
      decisions: { recommendation: string; records: { title: string; url: string; decision: string; summary: string }[] } | null;
      canAccept: boolean;
    };

function App() {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<FindingRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    call<Panel>('getPanel')
      .then(setPanel)
      .catch((e) => setError(String(e.message ?? e)));
  useEffect(() => {
    load();
  }, []);

  const revoke = async (row: FindingRow) => {
    setError(null);
    setBusy(true);
    try {
      await call('revokeRisk', { ids: [row.id] });
      await load();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
    setBusy(false);
  };

  if (!panel) return error ? <ErrorBanner error={error} /> : <Text>Loading...</Text>;
  if (!panel.tracked) return <Text>This issue has no open findings tracked by Security Context.</Text>;
  const { service, rows, decisions, canAccept } = panel;

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      <Stack space="space.050">
        <Text>
          <Strong>{service.name}</Strong>
          {service.team ? `, owned by ${service.team}` : ', no owning team set'}
        </Text>
        {service.contactAccountId && (
          <Inline space="space.050" alignBlock="center">
            <Text>Primary contact:</Text>
            <User accountId={service.contactAccountId} />
          </Inline>
        )}
      </Stack>

      <Stack space="space.100">
        {rows.map((r) => (
          <Inline key={r.id} space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={PRIORITY_LOOK[r.priority]}>{r.priority}</Lozenge>
            <Link href={r.url} openNewTab>
              {r.cve ?? r.advisory}
            </Link>
            {r.riskAccepted ? (
              <Tooltip content={r.riskAccepted.reason}>
                <Lozenge appearance="success">accepted until {r.riskAccepted.until}</Lozenge>
              </Tooltip>
            ) : (
              <Text>due {r.due}</Text>
            )}
            {r.overdue && <Lozenge appearance="removed">overdue</Lozenge>}
            {canAccept &&
              (r.riskAccepted ? (
                <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => revoke(r)}>
                  Revoke
                </Button>
              ) : (
                <Button appearance="subtle" spacing="compact" onClick={() => setAccepting(r)}>
                  Accept risk
                </Button>
              ))}
          </Inline>
        ))}
      </Stack>

      {decisions && (
        <Stack space="space.100">
          <Strong>Prior decisions</Strong>
          {decisions.records.map((d) => (
            <Text key={d.url}>
              [{d.decision}] <Link href={d.url} openNewTab>{d.title}</Link>: {d.summary}
            </Text>
          ))}
          <Text>Recommendation: {decisions.recommendation}</Text>
        </Stack>
      )}

      {!canAccept && <Text>Members of the owning team and Jira admins can accept risks here.</Text>}

      <ModalTransition>
        {accepting && (
          <AcceptModal
            row={accepting}
            siblings={rows.filter((x) => x.package === accepting.package && !x.riskAccepted)}
            onClose={() => setAccepting(null)}
            onSaved={() => {
              setAccepting(null);
              load();
            }}
          />
        )}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
