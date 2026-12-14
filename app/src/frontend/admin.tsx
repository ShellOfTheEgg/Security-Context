// Jira admin page (UI Kit): services, components, SLAs and the audit log.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Tooltip,
  User,
} from '@forge/react';
import type { AuditRecord, InventoryComponent, Service, Settings, Sla } from '../model';
import type { SpaceList } from '../confluence';
import { suggestProfile } from '../suggest';
import { AcceptModal, call, ErrorBanner, FindingRow, PRIORITY_LOOK } from './shared';

type Option = { label: string; value: string };
type Project = { id: string; key: string; name: string };
type TeamOption = { ari: string; name: string; suggested: boolean };
type Member = { accountId: string; name: string };

// Example name and version per ecosystem, shown as placeholders so the expected format is visible.
const EXAMPLES: Record<string, [string, string]> = {
  npm: ['lodash', '4.17.15'],
  PyPI: ['django', '3.2.0'],
  Maven: ['org.apache.logging.log4j:log4j-core', '2.14.1'],
  NuGet: ['Newtonsoft.Json', '12.0.1'],
  Go: ['github.com/gin-gonic/gin', 'v1.6.0'],
  RubyGems: ['actionpack', '6.0.0'],
  'crates.io': ['tokio', '1.0.0'],
  Packagist: ['laravel/framework', '8.0.0'],
};
const ECOSYSTEMS = Object.keys(EXAMPLES);
const EXPOSURES = ['public', 'external', 'internal'];
const CRITICALITIES = ['critical', 'high', 'medium', 'low'];
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
const opt = (v: string): Option => ({ label: v, value: v });

const head = (...labels: string[]) => ({ cells: labels.map((l) => ({ key: l, content: l })) });

// ---------- Services ----------

type ServiceDraft = Omit<Service, 'id' | 'revision'> & { id?: string; revision?: number };
const emptyService: ServiceDraft = {
  name: '',
  jiraProjectKey: '',
  teamAri: null,
  teamName: null,
  contactAccountId: null,
  exposure: 'internal',
  criticality: 'medium',
};

function ServiceModal({
  initial,
  projects,
  packageNames,
  onClose,
  onSaved,
}: {
  initial: ServiceDraft;
  projects: Project[];
  packageNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ServiceDraft>(initial);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const project = projects.find((p) => p.key === draft.jiraProjectKey);
  const suggestion = suggestProfile(draft, packageNames);

  useEffect(() => {
    call<TeamOption[]>('teamOptions', { projectId: project?.id }).then(setTeams).catch((e) => setError(String(e.message ?? e)));
  }, [project?.id]);

  useEffect(() => {
    if (!draft.teamAri) return setMembers([]);
    call<Member[]>('teamMembers', { teamAri: draft.teamAri }).then(setMembers).catch((e) => setError(String(e.message ?? e)));
  }, [draft.teamAri]);

  const set = (patch: Partial<ServiceDraft>) => setDraft({ ...draft, ...patch });
  const teamOptions = teams.map((t) => ({ label: t.suggested ? `${t.name} (linked to project)` : t.name, value: t.ari }));
  const memberOptions = members.map((m) => ({ label: m.name, value: m.accountId }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call('saveService', draft);
      onSaved();
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader>
        <ModalTitle>{draft.id ? 'Edit service' : 'Add service'}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          <ErrorBanner error={error} />
          <Box>
            <Label labelFor="svc-name">Service name</Label>
            <Textfield id="svc-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
          </Box>
          <Box>
            <Label labelFor="svc-project">Jira project (issues are raised here)</Label>
            <Select
              inputId="svc-project"
              options={projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }))}
              value={project ? { label: `${project.name} (${project.key})`, value: project.key } : null}
              onChange={(o: Option | null) => set({ jiraProjectKey: o?.value ?? '' })}
            />
          </Box>
          <Box>
            <Label labelFor="svc-team">Owning team (Teamwork Graph)</Label>
            <Select
              inputId="svc-team"
              isClearable
              options={teamOptions}
              value={draft.teamAri ? { label: draft.teamName ?? draft.teamAri, value: draft.teamAri } : null}
              onChange={(o: Option | null) =>
                set({ teamAri: o?.value ?? null, teamName: teams.find((t) => t.ari === o?.value)?.name ?? null, contactAccountId: null })
              }
            />
            <Text>Shows your teams and any team linked to the selected project.</Text>
          </Box>
          <Box>
            <Label labelFor="svc-contact">Primary contact (optional)</Label>
            <Select
              inputId="svc-contact"
              isClearable
              isDisabled={!draft.teamAri}
              options={memberOptions}
              value={memberOptions.find((m) => m.value === draft.contactAccountId) ?? null}
              onChange={(o: Option | null) => set({ contactAccountId: o?.value ?? null })}
            />
          </Box>
          <Inline space="space.200">
            <Box>
              <Label labelFor="svc-exposure">Exposure</Label>
              <Select inputId="svc-exposure" options={EXPOSURES.map(opt)} value={opt(draft.exposure)} onChange={(o: Option) => set({ exposure: o.value as Service['exposure'] })} />
            </Box>
            <Box>
              <Label labelFor="svc-criticality">Criticality</Label>
              <Select
                inputId="svc-criticality"
                options={CRITICALITIES.map(opt)}
                value={opt(draft.criticality)}
                onChange={(o: Option) => set({ criticality: o.value as Service['criticality'] })}
              />
            </Box>
          </Inline>
          {suggestion && (
            <SectionMessage appearance="discovery">
              <Text>
                Suggestion: {[suggestion.exposure && `exposure ${suggestion.exposure}`, suggestion.criticality && `criticality ${suggestion.criticality}`].filter(Boolean).join(' and ')}. This
                service {suggestion.reasons.join('; it ')}.
              </Text>
              <Inline>
                <Button onClick={() => set({ ...(suggestion.exposure ? { exposure: suggestion.exposure } : {}), ...(suggestion.criticality ? { criticality: suggestion.criticality } : {}) })}>
                  Apply suggestion
                </Button>
              </Inline>
            </SectionMessage>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="primary" isDisabled={saving || !draft.name.trim() || !draft.jiraProjectKey} onClick={save}>
          Save
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function SampleModal({ projects, digestSpaceKey, onClose, onLoaded }: { projects: Project[]; digestSpaceKey: string | null; onClose: () => void; onLoaded: (msg: string) => void }) {
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [teamAri, setTeamAri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const project = projects.find((p) => p.key === projectKey);

  useEffect(() => {
    call<TeamOption[]>('teamOptions', { projectId: project?.id }).then(setTeams).catch((e) => setError(String(e.message ?? e)));
  }, [project?.id]);

  const projectOptions = projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const teamOptions = teams.map((t) => ({ label: t.suggested ? `${t.name} (linked to project)` : t.name, value: t.ari }));

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await call<{ services: number; components: number; pageUrl: string | null }>('loadSample', {
        jiraProjectKey: projectKey,
        teamAri,
        teamName: teams.find((t) => t.ari === teamAri)?.name ?? null,
      });
      onLoaded(
        r.services === 0
          ? `The sample services already exist, so nothing was added; their Jira issues stay in the project chosen the first time. A scan starts in about a minute.`
          : `Added ${r.services} service(s) and ${r.components} component(s)${r.pageUrl ? ' and a sample decision page in Confluence' : ''}. A scan starts in about a minute: Jira issues appear in ${projectKey}, and findings in the Findings tab (click Refresh there).`,
      );
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setLoading(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader>
        <ModalTitle>Load sample data</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <ErrorBanner error={error} />
          <Text>
            Adds two sample services using real package versions with known advisories (log4j-core 2.14.1, lodash 4.17.15, express 4.17.1, axios 0.21.1, minimist 1.2.5 and
            PyYAML 5.3.1), then runs a scan. The scan raises Jira issues in the project you choose.
          </Text>
          <Box>
            <Label labelFor="sample-project">Jira project for the sample issues</Label>
            <Select inputId="sample-project" options={projectOptions} value={projectOptions.find((o) => o.value === projectKey) ?? null} onChange={(o: Option) => setProjectKey(o.value)} />
          </Box>
          <Box>
            <Label labelFor="sample-team">Owning team (optional)</Label>
            <Select inputId="sample-team" isClearable options={teamOptions} value={teamOptions.find((o) => o.value === teamAri) ?? null} onChange={(o: Option | null) => setTeamAri(o?.value ?? null)} />
          </Box>
          <SectionMessage appearance={digestSpaceKey ? 'information' : 'warning'}>
            <Text>
              {digestSpaceKey
                ? `A sample decision page is also created in the ${digestSpaceKey} Confluence space, so the issues show prior decisions.`
                : 'To also create a sample decision page (for the prior-decisions feature), choose a Confluence space in Settings first.'}
            </Text>
          </SectionMessage>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="primary" isDisabled={loading || !projectKey} onClick={load}>
          {loading ? 'Loading...' : 'Load sample data'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function ServicesTab({
  services,
  components,
  digestSpaceKey,
  reload,
}: {
  services: Service[];
  components: InventoryComponent[];
  digestSpaceKey: string | null;
  reload: () => void;
}) {
  const [editing, setEditing] = useState<ServiceDraft | null>(null);
  const [sampling, setSampling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    call<Project[]>('listProjects').then(setProjects).catch((e) => setError(String(e.message ?? e)));
  }, []);

  const remove = async (s: Service) => {
    if (confirming !== s.id) return setConfirming(s.id);
    setError(null);
    setBusy(true);
    try {
      await call('deleteService', { id: s.id, revision: s.revision });
      reload();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
    setBusy(false);
    setConfirming(null);
  };

  const packagesOf = (serviceId: string) => components.filter((c) => c.serviceId === serviceId).map((c) => c.name);
  const rows = services.map((s) => ({
    key: s.id,
    cells: [
      { key: 'name', content: s.name },
      { key: 'project', content: s.jiraProjectKey },
      { key: 'team', content: s.teamName ?? <Lozenge>no team</Lozenge> },
      { key: 'contact', content: s.contactAccountId ? <User accountId={s.contactAccountId} /> : '-' },
      { key: 'exposure', content: s.exposure },
      {
        key: 'criticality',
        content: (
          <Inline space="space.100">
            <Text>{s.criticality}</Text>
            {suggestProfile(s, packagesOf(s.id)) && <Lozenge appearance="new">review</Lozenge>}
          </Inline>
        ),
      },
      { key: 'components', content: String(components.filter((c) => c.serviceId === s.id).length) },
      {
        key: 'actions',
        content: (
          <Inline space="space.100">
            <Button appearance="subtle" onClick={() => setEditing(s)}>
              Edit
            </Button>
            <Button appearance={confirming === s.id ? 'danger' : 'subtle'} isDisabled={busy} onClick={() => remove(s)}>
              {confirming === s.id ? 'Confirm delete' : 'Delete'}
            </Button>
          </Inline>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      {notice && (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      )}
      <Inline space="space.100">
        <Button appearance="primary" onClick={() => setEditing(emptyService)}>
          Add service
        </Button>
        <Button onClick={() => setSampling(true)}>Load sample data</Button>
      </Inline>
      <DynamicTable
        head={head('Service', 'Jira project', 'Team', 'Primary contact', 'Exposure', 'Criticality', 'Components', '')}
        rows={rows}
        emptyView={<Text>No services yet. Add the services your teams run.</Text>}
      />
      <ModalTransition>
        {sampling && (
          <SampleModal
            projects={projects}
            digestSpaceKey={digestSpaceKey}
            onClose={() => setSampling(false)}
            onLoaded={(msg) => {
              setSampling(false);
              setNotice(msg);
              reload();
            }}
          />
        )}
      </ModalTransition>
      <ModalTransition>
        {editing && (
          <ServiceModal
            initial={editing}
            projects={projects}
            packageNames={editing.id ? packagesOf(editing.id) : []}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
      </ModalTransition>
    </Stack>
  );
}

// ---------- Components ----------

function ComponentsTab({ services, components, reload }: { services: Service[]; components: InventoryComponent[]; reload: () => void }) {
  const [draft, setDraft] = useState({ name: '', ecosystem: 'npm', version: '', serviceId: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const serviceOptions = services.map((s) => ({ label: s.name, value: s.id }));

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
      reload();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
    setBusy(false);
  };
  const add = () => run(() => call('saveComponent', draft).then(() => setDraft({ ...draft, name: '', version: '' })));
  const remove = (id: string) => run(() => call('deleteComponent', { id }));

  const rows = components.map((c) => ({
    key: c.id,
    cells: [
      { key: 'name', content: c.name },
      { key: 'ecosystem', content: c.ecosystem },
      { key: 'version', content: c.version },
      { key: 'service', content: services.find((s) => s.id === c.serviceId)?.name ?? '?' },
      {
        key: 'actions',
        content: (
          <Button appearance="subtle" isDisabled={busy} onClick={() => remove(c.id)}>
            Remove
          </Button>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      {services.length === 0 ? (
        <SectionMessage appearance="information">
          <Text>Add a service first. Every component belongs to a service.</Text>
        </SectionMessage>
      ) : (
        <Inline space="space.150" alignBlock="end">
          <Box>
            <Label labelFor="cmp-name">Package</Label>
            <Textfield id="cmp-name" value={draft.name} placeholder={EXAMPLES[draft.ecosystem][0]} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </Box>
          <Box>
            <Label labelFor="cmp-eco">Ecosystem</Label>
            <Select inputId="cmp-eco" options={ECOSYSTEMS.map(opt)} value={opt(draft.ecosystem)} onChange={(o: Option) => setDraft({ ...draft, ecosystem: o.value })} />
          </Box>
          <Box>
            <Label labelFor="cmp-version">Version</Label>
            <Textfield id="cmp-version" value={draft.version} placeholder={EXAMPLES[draft.ecosystem][1]} onChange={(e) => setDraft({ ...draft, version: e.target.value })} />
          </Box>
          <Box>
            <Label labelFor="cmp-service">Service</Label>
            <Select
              inputId="cmp-service"
              options={serviceOptions}
              value={serviceOptions.find((o) => o.value === draft.serviceId) ?? null}
              onChange={(o: Option) => setDraft({ ...draft, serviceId: o.value })}
            />
          </Box>
          <Button appearance="primary" isDisabled={busy || !draft.name.trim() || !draft.version.trim() || !draft.serviceId} onClick={add}>
            Add component
          </Button>
        </Inline>
      )}
      <DynamicTable head={head('Package', 'Ecosystem', 'Version', 'Service', '')} rows={rows} emptyView={<Text>No components yet.</Text>} />
    </Stack>
  );
}

// ---------- Settings ----------

type SlaDraft = Record<string, string>;
const toDraft = (sla: Partial<Sla> | undefined): SlaDraft => Object.fromEntries(PRIORITIES.map((p) => [p, sla?.[p] ? String(sla[p]) : '']));

function SlaRow({ prefix, value, onChange }: { prefix: string; value: SlaDraft; onChange: (v: SlaDraft) => void }) {
  return (
    <Inline space="space.150">
      {PRIORITIES.map((p) => (
        <Box key={p}>
          <Label labelFor={`${prefix}-${p}`}>{p} (days)</Label>
          <Textfield id={`${prefix}-${p}`} type="number" value={value[p]} onChange={(e) => onChange({ ...value, [p]: e.target.value })} />
        </Box>
      ))}
    </Inline>
  );
}

function SettingsTab({ settings, services, reload }: { settings: Settings; services: Service[]; reload: () => void }) {
  const [defaults, setDefaults] = useState<SlaDraft>(toDraft(settings.defaultSla));
  const teams = [...new Map(services.filter((s) => s.teamAri).map((s) => [s.teamAri!, s.teamName ?? s.teamAri!])).entries()];
  const [overrides, setOverrides] = useState<Record<string, SlaDraft>>(Object.fromEntries(teams.map(([ari]) => [ari, toDraft(settings.teamSla[ari])])));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [spaceId, setSpaceId] = useState<string | null>(settings.digestSpace?.id ?? null);
  const [spaces, setSpaces] = useState<SpaceList | null>(null);

  useEffect(() => {
    call<SpaceList>('listSpaces').then(setSpaces).catch((e) => setError(String(e.message ?? e)));
  }, []);
  const spaceOptions = spaces?.available ? spaces.spaces.map((sp) => ({ label: `${sp.name} (${sp.key})`, value: sp.id })) : [];
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<string | null>(null);
  const publish = async () => {
    setPublishing(true);
    setError(null);
    try {
      const { url } = await call<{ url: string | null }>('publishDigest');
      setPublished(url ?? 'published');
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
    setPublishing(false);
  };

  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      await call('saveSettings', { defaultSla: defaults, teamSla: overrides, digestSpaceId: spaceId });
      setSaved(true);
      reload();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  return (
    <Stack space="space.300">
      <ErrorBanner error={error} />
      {saved && (
        <SectionMessage appearance="success">
          <Text>Settings saved.</Text>
        </SectionMessage>
      )}
      <Stack space="space.100">
        <Heading size="small">Resolution SLA by priority</Heading>
        <Text>Raised issues get a due date this many days out.</Text>
        <SlaRow prefix="default" value={defaults} onChange={setDefaults} />
      </Stack>
      {teams.length > 0 && (
        <Stack space="space.200">
          <Heading size="small">Team overrides</Heading>
          <Text>Leave a field empty to use the default.</Text>
          {teams.map(([ari, name]) => (
            <Stack key={ari} space="space.050">
              <Text>{name}</Text>
              <SlaRow prefix={ari} value={overrides[ari] ?? toDraft(undefined)} onChange={(v) => setOverrides({ ...overrides, [ari]: v })} />
            </Stack>
          ))}
        </Stack>
      )}
      <Stack space="space.100">
        <Heading size="small">Weekly digest</Heading>
        {spaces && !spaces.available ? (
          <SectionMessage appearance="warning">
            <Text>Confluence is not reachable from this app ({spaces.reason}). The weekly digest needs Confluence on this site.</Text>
          </SectionMessage>
        ) : (
          <Box>
            <Label labelFor="digest-space">Confluence space for the weekly digest</Label>
            <Select
              inputId="digest-space"
              isClearable
              isLoading={spaces === null}
              options={spaceOptions}
              value={spaceOptions.find((o) => o.value === spaceId) ?? null}
              onChange={(o: Option | null) => setSpaceId(o?.value ?? null)}
            />
          </Box>
        )}
        <Text>A new page is published every week. Publishing again in the same week updates that week's page.</Text>
        {settings.digestSpace && (
          <Inline space="space.150" alignBlock="center">
            <Button isDisabled={publishing} onClick={publish}>
              {publishing ? 'Publishing...' : `Publish digest now to ${settings.digestSpace.key}`}
            </Button>
            {published && (published.startsWith('http') ? <Link href={published} openNewTab>Open the digest page</Link> : <Text>Published.</Text>)}
          </Inline>
        )}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Owner lookups</Heading>
        <Inline space="space.100" alignBlock="center">
          <Text>Daily Teamwork Graph lookups run as:</Text>
          {settings.graphAccountId ? <User accountId={settings.graphAccountId} /> : <Lozenge appearance="moved">not set</Lozenge>}
        </Inline>
        <Text>Saving settings makes you the account used for these lookups. It sees only the teams you can see.</Text>
      </Stack>
      <Inline>
        <Button appearance="primary" onClick={save}>
          Save settings
        </Button>
      </Inline>
    </Stack>
  );
}

// ---------- Audit ----------

function AuditTab() {
  const [records, setRecords] = useState<AuditRecord[] | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const scan = async () => {
    setError(null);
    try {
      await call('runScan');
      setStarted(true);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const load = (next?: string) =>
    call<{ records: AuditRecord[]; cursor?: string }>('listAudit', { cursor: next })
      .then((page) => {
        setRecords((prev) => (next ? [...(prev ?? []), ...page.records] : page.records));
        setCursor(page.cursor);
      })
      .catch((e) => setError(String(e.message ?? e)));

  useEffect(() => {
    load();
  }, []);

  const rows = (records ?? []).map((r, i) => ({
    key: `${r.at}-${i}`,
    cells: [
      { key: 'at', content: new Date(r.at).toLocaleString() },
      { key: 'actor', content: r.actor === 'system' ? 'System' : r.actor === 'closed-account' /* CLOSED_ACCOUNT; model.ts uses node:crypto, so not imported here */ ? 'Closed account' : <User accountId={r.actor} /> },
      { key: 'action', content: r.action },
      { key: 'subject', content: r.subject },
      {
        key: 'detail',
        content: r.contact ? (
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text>{r.detail}</Text>
            <User accountId={r.contact} />
          </Inline>
        ) : (
          r.detail
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      <Inline space="space.150" alignBlock="center">
        <Button appearance="primary" isDisabled={started} onClick={scan}>
          Run scan now
        </Button>
        <Button onClick={() => load()}>Refresh</Button>
        <Text>The scan also runs automatically once a day.</Text>
      </Inline>
      {started && (
        <SectionMessage appearance="information">
          <Text>Scan started. It takes from a few seconds to a few minutes; click Refresh to see its results here (look for scan.completed).</Text>
        </SectionMessage>
      )}
      <DynamicTable head={head('When', 'Who', 'Action', 'Subject', 'Detail')} rows={rows} isLoading={records === null} emptyView={<Text>Nothing recorded yet.</Text>} />
      {cursor && (
        <Inline>
          <Button onClick={() => load(cursor)}>Load more</Button>
        </Inline>
      )}
    </Stack>
  );
}

// ---------- Findings ----------

function FindingsTab() {
  const [rows, setRows] = useState<FindingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<FindingRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () =>
    call<FindingRow[]>('listFindings')
      .then(setRows)
      .catch((e) => setError(String(e.message ?? e)));
  useEffect(() => {
    load();
  }, []);

  const revoke = async (row: FindingRow) => {
    setError(null);
    setBusy(row.id);
    try {
      await call('revokeRisk', { ids: [row.id] });
      await load();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
    setBusy(null);
  };

  const table = (rows ?? []).map((r) => ({
    key: r.id,
    cells: [
      { key: 'priority', content: <Lozenge appearance={PRIORITY_LOOK[r.priority]}>{r.priority}</Lozenge> },
      { key: 'advisory', content: <Link href={r.url} openNewTab>{r.cve ?? r.advisory}</Link> },
      { key: 'package', content: r.package },
      { key: 'service', content: r.service },
      {
        key: 'due',
        content: (
          <Inline space="space.050" alignBlock="center">
            <Text>{r.riskAccepted ? '-' : r.due}</Text>
            {r.overdue && <Lozenge appearance="removed">overdue</Lozenge>}
          </Inline>
        ),
      },
      { key: 'issue', content: r.jiraIssue ? <Link href={`/browse/${r.jiraIssue}`}>{r.jiraIssue}</Link> : '-' },
      {
        key: 'status',
        content: r.riskAccepted ? (
          <Tooltip content={r.riskAccepted.reason}>
            <Lozenge appearance="success">accepted until {r.riskAccepted.until}</Lozenge>
          </Tooltip>
        ) : (
          <Lozenge>open</Lozenge>
        ),
      },
      {
        key: 'actions',
        content: r.riskAccepted ? (
          <Button appearance="subtle" isDisabled={busy !== null} onClick={() => revoke(r)}>
            Revoke
          </Button>
        ) : (
          <Button appearance="subtle" onClick={() => setAccepting(r)}>
            Accept risk
          </Button>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <ErrorBanner error={error} />
      <Inline space="space.150" alignBlock="center">
        <Button onClick={() => load()}>Refresh</Button>
        <Text>Open findings from the latest scan, overdue first. Owning teams can also accept a risk by asking the Rovo agent.</Text>
      </Inline>
      <DynamicTable
        // Widths in percent: without them Due and Issue get squeezed and wrap ("2026-/12-14") on narrow windows.
        head={{
          cells: (
            [
              ['Priority', 7],
              ['Advisory', 14],
              ['Package', 22],
              ['Service', 14],
              ['Due', 13],
              ['Issue', 8],
              ['Status', 11],
              ['', 11],
            ] as const
          ).map(([content, width]) => ({ key: content || 'actions', content, width })),
        }}
        rows={table}
        isLoading={rows === null}
        emptyView={<Text>No findings yet. If a scan is running, click Refresh in a minute; otherwise run one from the Audit log tab.</Text>}
      />
      <ModalTransition>
        {accepting && (
          <AcceptModal
            row={accepting}
            siblings={(rows ?? []).filter((x) => x.package === accepting.package && x.service === accepting.service && !x.riskAccepted)}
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

// ---------- Page ----------

type State = { settings: Settings; services: Service[]; components: InventoryComponent[] };

function App() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () =>
    call<State>('getState')
      .then((s) => (setState(s), setError(null)))
      .catch((e) => setError(String(e.message ?? e)));

  useEffect(() => {
    reload();
  }, []);

  if (!state) return error ? <ErrorBanner error={error} /> : <Text>Loading...</Text>;

  return (
    <Stack space="space.100">
    <ErrorBanner error={error} />
    {/* Unmounting reloads Findings and the Audit log each time their tab is opened. */}
    <Tabs id="security-context-admin" shouldUnmountTabPanelOnChange>
      <TabList>
        <Tab>Findings</Tab>
        <Tab>Services</Tab>
        <Tab>Components</Tab>
        <Tab>Settings</Tab>
        <Tab>Audit log</Tab>
      </TabList>
      <TabPanel>
        <Box paddingBlock="space.200">
          <FindingsTab />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">
          <ServicesTab services={state.services} components={state.components} digestSpaceKey={state.settings.digestSpace?.key ?? null} reload={reload} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">
          <ComponentsTab services={state.services} components={state.components} reload={reload} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">
          <SettingsTab key={JSON.stringify(state.services.map((s) => s.teamAri))} settings={state.settings} services={state.services} reload={reload} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.200">
          <AuditTab />
        </Box>
      </TabPanel>
    </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
