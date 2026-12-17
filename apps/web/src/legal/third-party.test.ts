// The third-party notices are checked against the installed packages. The test fails when a shipped package is missing
// from the notices, when the generated files are out of date, or when a licence is neither allowed nor an explicit
// exception. Regenerate with `npm run notices`.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DATA_FILE,
  NOTICE_FILE,
  buildData,
  licenceAllowed,
  policyProblems,
  readPolicy,
  renderNotices,
  shippedPackages,
  type LicencePolicy,
  type NoticeData,
} from '../../../../scripts/third-party-notices.mjs';

// Both are small synchronous reads, so they load when the file does.
const committed = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as NoticeData;
const policy: LicencePolicy = readPolicy();

describe('shipped packages', () => {
  it('every npm package the web app and the server need at run time is in the notices', () => {
    const listed = new Set(committed.packages.map((p) => `${p.name}@${p.version}`));
    const missing = shippedPackages()
      .map((p) => `${p.name}@${p.version}`)
      .filter((key) => !listed.has(key));
    expect(missing).toEqual([]);
  });

  it('lists no package that is no longer installed', () => {
    const installed = new Set(shippedPackages().map((p) => `${p.name}@${p.version}`));
    const stale = committed.packages.map((p) => `${p.name}@${p.version}`).filter((key) => !installed.has(key));
    expect(stale).toEqual([]);
  });

  it('every package has its licence text, or its notices say so', () => {
    const bare = committed.packages.filter((p) => p.files.length === 0).map((p) => p.name);
    expect(bare).toEqual([]);
  });
});

describe('generated files', () => {
  it('the data the Licences page reads is what the script builds now', () => {
    expect(committed).toEqual(buildData());
  });

  it('THIRD_PARTY_NOTICES.md is what the script renders now', () => {
    expect(readFileSync(NOTICE_FILE, 'utf8')).toBe(renderNotices(committed));
  });
});

describe('licence policy', () => {
  it('every licence is allowed, or is an explicit exception with a reason', () => {
    expect(policyProblems(committed, policy)).toEqual([]);
  });

  it('every exception matches something that is shipped, and has a reason', () => {
    for (const e of policy.packageExceptions) {
      const hit = committed.packages.find((p) => p.name === e.name && p.version === e.version && p.licence === e.licence);
      expect(hit, `${e.name} ${e.version}`).toBeTruthy();
      expect(e.reason.trim().length).toBeGreaterThan(0);
    }
    for (const e of policy.componentExceptions) {
      const hit = committed.components.find((c) => c.id === e.id && c.licence === e.licence);
      expect(hit, `component ${e.id}`).toBeTruthy();
      expect(e.reason.trim().length).toBeGreaterThan(0);
    }
  });

  it('a component with no licence text says what is missing', () => {
    for (const c of committed.components) {
      if (c.files.length === 0) expect(c.note, c.id).toBeTruthy();
    }
  });

  it('reports a copyleft package that has no exception', () => {
    const fake: NoticeData = {
      packages: [{ name: 'some-lib', version: '1.0.0', licence: 'GPL-3.0-only', homepage: null, repository: null, files: [] }],
      components: [],
    };
    const problems = policyProblems(fake, policy);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('some-lib@1.0.0');
  });

  it('reports a package with no licence declared', () => {
    const fake: NoticeData = {
      packages: [{ name: 'no-licence', version: '0.0.1', licence: '', homepage: null, repository: null, files: [] }],
      components: [],
    };
    expect(policyProblems(fake, policy)).toHaveLength(1);
  });
});

describe('licence expressions', () => {
  const allowed = policy.allowedLicences;

  it('accepts permissive licences', () => {
    expect(licenceAllowed('MIT', allowed)).toBe(true);
    expect(licenceAllowed('Apache-2.0', allowed)).toBe(true);
    expect(licenceAllowed('BSD-3-Clause', allowed)).toBe(true);
    expect(licenceAllowed('MIT AND ISC', allowed)).toBe(true);
  });

  it('an OR needs one side allowed, an AND needs both', () => {
    expect(licenceAllowed('MIT OR GPL-3.0-only', allowed)).toBe(true);
    expect(licenceAllowed('MIT AND GPL-3.0-only', allowed)).toBe(false);
    expect(licenceAllowed('(MIT OR Apache-2.0) AND LGPL-2.1-only', allowed)).toBe(false);
  });

  it('a WITH exception does not make a copyleft base licence allowed', () => {
    expect(licenceAllowed('LGPL-2.1-only WITH OCCT-exception-1.0', allowed)).toBe(false);
    expect(licenceAllowed('(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0', allowed)).toBe(false);
  });

  it('rejects licences that are not on the list, and text that is not a licence', () => {
    expect(licenceAllowed('GPL-3.0-only', allowed)).toBe(false);
    expect(licenceAllowed('AGPL-3.0-or-later', allowed)).toBe(false);
    expect(licenceAllowed('SEE LICENSE IN file.txt', allowed)).toBe(false);
    expect(licenceAllowed('', allowed)).toBe(false);
    expect(licenceAllowed(undefined, allowed)).toBe(false);
    expect(licenceAllowed('(MIT', allowed)).toBe(false);
    expect(licenceAllowed('MIT OR', allowed)).toBe(false);
  });
});
