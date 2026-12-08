import { describe, expect, it } from 'vitest';
import {
  extractManifestInputSpecs,
  parseManifest,
  parseTimestampPolicy,
} from '../src/manifest.js';

describe('manifest parser', () => {
  it('parses the minimal Harbor M1 contract manifest with exact line spans', () => {
    const raw = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
folders:
  - id: places
    name: Places
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
    folder: places
    defaults: { order: 600 }
build:
  timestamp: fixed:0
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(false);
    expect(res.diagnostics).toEqual([]);
    expect(res.manifest?.id).toBe('harbor');
    expect(res.lineIndex.getSpan(['sources', 0, 'defaults', 'order']).startLine).toBe(14);
    const specs = extractManifestInputSpecs(res.manifest!, res.lineIndex);
    expect(specs).toHaveLength(1);
    expect(specs[0]?.id).toBe('source:sites');
    expect(specs[0]?.patterns).toEqual(['lore/*.md']);
  });

  it('rejects duplicate YAML keys at the exact duplicate line', () => {
    const raw = `schemaVersion: 1
kind: card
id: harbor
id: duplicate
card:
  name: Harbor
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(true);
    expect(res.diagnostics[0]?.code).toBe('MAN-001');
    expect(res.diagnostics[0]?.line).toBe(4);
  });

  it('reports unknown manifest keys at their exact YAML location', () => {
    const raw = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
  mysteryKey: 42
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(true);
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0]?.code).toBe('MAN-001');
    expect(res.diagnostics[0]?.line).toBe(6);
    expect(res.diagnostics[0]?.message).toContain('mysteryKey');
  });

  it('rejects unsupported schemaVersion and kind before running readers', () => {
    const raw = `schemaVersion: 2
kind: plugin
id: mod
card:
  name: Mod
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(true);
    expect(res.manifest).toBeNull();
    expect(res.diagnostics.map((d) => d.line)).toEqual([1, 2]);
  });

  it('parses kind: module manifests with module metadata and binary asset specs', () => {
    const raw = `schemaVersion: 1
kind: module
id: status-hud
module:
  name: Status HUD
  description: Reusable status window module
  namespace: status_hud
  lowLevelAccess: false
  hideIcon: true
assets:
  icon: assets/icon.png
  files: assets/imgs/*.webp
build:
  timestamp: fixed:1700000000
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(false);
    expect(res.manifest?.kind).toBe('module');
    expect(res.manifest?.module?.namespace).toBe('status_hud');
    const specs = extractManifestInputSpecs(res.manifest!, res.lineIndex);
    expect(specs.some((s) => s.id === 'assets.icon' && s.binary)).toBe(true);
    expect(specs.some((s) => s.id === 'assets.files' && s.binary)).toBe(true);
  });

  it('rejects duplicate folder IDs, duplicate final folder keys, and unknown folder refs', () => {
    const raw = `schemaVersion: 1
kind: card
id: bot
card:
  name: Bot
folders:
  - id: a
    name: A
    key: shared
  - id: b
    name: B
    key: shared
sources:
  - id: s1
    files: lore/*.md
    format: frontmatter
    folder: nonexistent
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(true);
    expect(res.diagnostics.some((d) => d.message.includes('Duplicate final folder key'))).toBe(true);
    expect(res.diagnostics.some((d) => d.message.includes('Unknown folder "nonexistent"'))).toBe(true);
  });

  it('validates output filenames and rejects duplicates or separators', () => {
    const raw = `schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
outputs:
  card: ../evil.json
  lorebook: same.json
  regex: same.json
`;
    const res = parseManifest(raw);
    expect(res.hasBlockingError).toBe(true);
    expect(res.diagnostics.some((d) => d.message.includes('Invalid output filename'))).toBe(true);
    expect(res.diagnostics.some((d) => d.message.includes('Duplicate output filename'))).toBe(true);
  });

  it('parses build.timestamp policies and rejects malformed fixed values', () => {
    expect(parseTimestampPolicy(undefined).policy).toEqual({ kind: 'git' });
    expect(parseTimestampPolicy('epoch').policy).toEqual({ kind: 'epoch' });
    expect(parseTimestampPolicy('now').policy).toEqual({ kind: 'now' });
    expect(parseTimestampPolicy('fixed:1700000000').policy).toEqual({
      kind: 'fixed',
      unix: 1700000000,
    });
    expect(parseTimestampPolicy('fixed:abc').policy).toBeNull();
    expect(parseTimestampPolicy('fixed:-5').policy).toBeNull();
  });
});
