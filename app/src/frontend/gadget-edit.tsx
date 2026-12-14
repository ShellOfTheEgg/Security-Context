// Settings for the Security Context dashboard gadget: optionally narrow it to one team and/or one service.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Inline, Label, Select, Stack, useProductContext } from '@forge/react';
import { view } from '@forge/bridge';
import type { dashboardSummary } from '../gadget/resolver';
import { call, ErrorBanner } from './shared';

type Option = { label: string; value: string };
const ALL = '';

function Edit() {
  const context = useProductContext();
  const saved = (context?.extension as { gadgetConfiguration?: { team?: string; service?: string } } | undefined)?.gadgetConfiguration;
  const [options, setOptions] = useState<{ teams: string[]; services: string[] } | null>(null);
  const [team, setTeam] = useState<string>(ALL);
  const [service, setService] = useState<string>(ALL);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTeam(saved?.team ?? ALL);
    setService(saved?.service ?? ALL);
  }, [saved?.team, saved?.service]);
  useEffect(() => {
    call<ReturnType<typeof dashboardSummary>>('getSummary', {})
      .then((s) => setOptions(s.options))
      .catch((e) => setError(String(e.message ?? e)));
  }, []);

  const teamOptions: Option[] = [{ label: 'All teams', value: ALL }, ...(options?.teams ?? []).map((t) => ({ label: t, value: t }))];
  const serviceOptions: Option[] = [{ label: 'All services', value: ALL }, ...(options?.services ?? []).map((t) => ({ label: t, value: t }))];

  const save = () => view.submit({ team: team || null, service: service || null }).catch((e: Error) => setError(String(e.message ?? e)));

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      <Box>
        <Label labelFor="gadget-team">Team</Label>
        <Select inputId="gadget-team" isLoading={!options && !error} options={teamOptions} value={teamOptions.find((o) => o.value === team) ?? teamOptions[0]} onChange={(o: Option) => setTeam(o.value)} />
      </Box>
      <Box>
        <Label labelFor="gadget-service">Service</Label>
        <Select inputId="gadget-service" isLoading={!options && !error} options={serviceOptions} value={serviceOptions.find((o) => o.value === service) ?? serviceOptions[0]} onChange={(o: Option) => setService(o.value)} />
      </Box>
      <Inline space="space.100">
        <Button appearance="primary" onClick={save}>
          Save
        </Button>
        <Button appearance="subtle" onClick={() => view.close()}>
          Cancel
        </Button>
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Edit />
  </React.StrictMode>,
);
