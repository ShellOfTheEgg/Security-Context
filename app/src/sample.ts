// Sample data so a new installation (a judge's site, a demo) shows real findings within minutes.
// Real packages at versions with well-known public advisories; services and the decision page are fictional and labelled as samples.
import { upsertPage } from './confluence';
import { ConflictError, parseComponent, parseService } from './model';
import * as store from './store';

export const SAMPLE_SERVICES = [
  {
    name: 'Checkout API (sample)',
    exposure: 'public',
    criticality: 'high',
    components: [
      { ecosystem: 'Maven', name: 'org.apache.logging.log4j:log4j-core', version: '2.14.1' },
      { ecosystem: 'npm', name: 'lodash', version: '4.17.15' },
      { ecosystem: 'npm', name: 'express', version: '4.17.1' },
    ],
  },
  {
    name: 'Search Service (sample)',
    exposure: 'internal',
    criticality: 'medium',
    components: [
      { ecosystem: 'npm', name: 'axios', version: '0.21.1' },
      { ecosystem: 'npm', name: 'minimist', version: '1.2.5' },
      { ecosystem: 'PyPI', name: 'pyyaml', version: '5.3.1' },
    ],
  },
] as const;

export const SAMPLE_PAGE_TITLE = 'Sample: security decisions log (Security Context demo)';

// Two fictional decisions the prior-decisions step should find: one partial mitigation, one accepted risk.
export const SAMPLE_PAGE_BODY = [
  '<p><em>Sample content created by the Security Context app to demonstrate prior-decision lookup. Safe to delete.</em></p>',
  '<h2>Log4j in Checkout API</h2>',
  '<p>Decision (sample): CVE-2021-44228 (Log4Shell) in log4j-core is mitigated in Checkout API by setting log4j2.formatMsgNoLookups=true and blocking outbound LDAP. ',
  'The upgrade of log4j-core is planned for the next release. Owner: the Checkout API team.</p>',
  '<h2>lodash prototype pollution</h2>',
  '<p>Decision (sample): we accept the risk of CVE-2020-8203 in lodash in Checkout API until the next quarterly review. ',
  'The affected function (zipObjectDeep) is not called with user input. Review again before the end of the quarter.</p>',
].join('');

export interface SampleRequest {
  jiraProjectKey: string;
  teamAri: string | null;
  teamName: string | null;
}

/** Creates the sample services and components (skipping any that already exist) and, if a digest space is set, the sample page. */
export async function loadSample(req: SampleRequest, actor: string) {
  const existing = new Map((await store.listServices()).map((s) => [s.name.toLowerCase(), s]));
  let services = 0;
  let components = 0;
  for (const sample of SAMPLE_SERVICES) {
    let service = existing.get(sample.name.toLowerCase());
    if (!service) {
      service = parseService({ ...req, name: sample.name, contactAccountId: null, exposure: sample.exposure, criticality: sample.criticality }).service;
      await store.createService(service);
      services++;
    }
    for (const c of sample.components) {
      try {
        await store.createComponent(parseComponent({ ...c, serviceId: service.id }, new Set([service.id])));
        components++;
      } catch (e) {
        if (!(e instanceof ConflictError)) throw e; // already listed: keep it
      }
    }
  }
  const space = (await store.getSettings()).digestSpace;
  const pageUrl = space ? await upsertPage(space.id, SAMPLE_PAGE_TITLE, SAMPLE_PAGE_BODY) : null;
  await store.audit({
    actor,
    action: 'sample.loaded',
    subject: 'Sample data',
    detail: `${services} service(s) and ${components} component(s) added in ${req.jiraProjectKey}; ${space ? `decision page in ${space.key}` : 'no decision page (no Confluence space set)'}`,
  });
  return { services, components, pageUrl };
}
