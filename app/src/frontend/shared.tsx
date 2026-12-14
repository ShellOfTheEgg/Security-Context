// UI pieces shared by the admin page and the issue panel.
import React, { useState } from 'react';
import { Box, Button, Checkbox, DatePicker, Label, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, SectionMessage, Stack, Text, TextArea } from '@forge/react';
import { invoke } from '@forge/bridge';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export async function call<T>(name: string, payload?: object): Promise<T> {
  const res = (await invoke(name, payload)) as Result<T>; // no metadata requested, so the body comes back as-is
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export function ErrorBanner({ error }: { error: string | null }) {
  return error ? (
    <SectionMessage appearance="error">
      <Text>{error}</Text>
    </SectionMessage>
  ) : null;
}

export type FindingRow = {
  id: string;
  service: string;
  package: string;
  advisory: string;
  cve: string | null;
  url: string;
  summary: string;
  priority: string;
  due: string;
  overdue: boolean;
  jiraIssue: string | null;
  riskAccepted: { until: string; reason: string } | null;
};

export const PRIORITY_LOOK: Record<string, 'removed' | 'moved' | 'inprogress' | 'default'> = { P1: 'removed', P2: 'moved', P3: 'inprogress', P4: 'default' };
const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export function AcceptModal({ row, siblings, onClose, onSaved }: { row: FindingRow; siblings: FindingRow[]; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState(isoDay(30));
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call('acceptRisk', { ids: all ? siblings.map((s) => s.id) : [row.id], reason, until });
      onSaved();
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader>
        <ModalTitle>Accept risk</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <ErrorBanner error={error} />
          <Text>
            {row.cve ?? row.advisory} in {row.package} ({row.service}). While accepted, it does not set the issue's priority or due date. When the acceptance ends, the
            scan puts it back under the SLA.
          </Text>
          <Box>
            <Label labelFor="accept-reason">Reason, at least 10 characters (recorded in the audit log and on the Jira issue)</Label>
            <TextArea id="accept-reason" value={reason} placeholder="For example: the vulnerable feature is disabled by configuration; upgrade planned for the next release." onChange={(e) => setReason(e.target.value)} />
          </Box>
          <Box>
            <Label labelFor="accept-until">Accepted until (at most 90 days)</Label>
            <DatePicker id="accept-until" value={until} minDate={isoDay(1)} maxDate={isoDay(90)} onChange={(v: string) => setUntil(v)} />
          </Box>
          {siblings.length > 1 && (
            <Checkbox
              label={`Apply to all ${siblings.length} open advisories of ${row.package} in ${row.service}`}
              isChecked={all}
              onChange={() => setAll(!all)}
            />
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="primary" isDisabled={saving || reason.trim().length < 10} onClick={save}>
          Accept risk
        </Button>
      </ModalFooter>
    </Modal>
  );
}
