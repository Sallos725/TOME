#!/usr/bin/env node
/**
 * Temporary M1 parity verification tool (§9.3 of docs/ARCHITECTURE.md).
 * Compares legacy `bash bot/build_risu.sh` outputs against `tome build` in isolated
 * temporary directories without modifying the target worktree or copying bot content
 * into the TOME repository.
 *
 * Usage:
 *   node scripts/verify-afterglow.mjs <afterglow-repo-path> [--rev <git-rev>]
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOME_ROOT = path.resolve(__dirname, '..');
const TOME_BIN = path.join(TOME_ROOT, 'packages', 'cli', 'dist', 'bin.js');

function escapePointerToken(token) {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

function diffJson(expected, actual, pointer = '', ignorePointers = new Set(), diffs = []) {
  if (ignorePointers.has(pointer)) return diffs;

  if (expected === actual) return diffs;

  if (
    expected === null ||
    actual === null ||
    typeof expected !== 'object' ||
    typeof actual !== 'object'
  ) {
    diffs.push({
      pointer: pointer || '/',
      expected,
      actual,
    });
    return diffs;
  }

  const expIsArr = Array.isArray(expected);
  const actIsArr = Array.isArray(actual);
  if (expIsArr !== actIsArr) {
    diffs.push({
      pointer: pointer || '/',
      expected: expIsArr ? 'Array' : 'Object',
      actual: actIsArr ? 'Array' : 'Object',
    });
    return diffs;
  }

  if (expIsArr) {
    const maxLen = Math.max(expected.length, actual.length);
    for (let i = 0; i < maxLen; i++) {
      const childPtr = `${pointer}/${i}`;
      if (i >= expected.length) {
        diffs.push({ pointer: childPtr, expected: '<missing>', actual: actual[i] });
      } else if (i >= actual.length) {
        diffs.push({ pointer: childPtr, expected: expected[i], actual: '<missing>' });
      } else {
        diffJson(expected[i], actual[i], childPtr, ignorePointers, diffs);
      }
    }
    return diffs;
  }

  const allKeys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of [...allKeys].sort()) {
    const childPtr = `${pointer}/${escapePointerToken(key)}`;
    if (ignorePointers.has(childPtr)) continue;
    const inExp = Object.prototype.hasOwnProperty.call(expected, key);
    const inAct = Object.prototype.hasOwnProperty.call(actual, key);
    if (!inExp) {
      diffs.push({ pointer: childPtr, expected: '<missing>', actual: actual[key] });
    } else if (!inAct) {
      diffs.push({ pointer: childPtr, expected: expected[key], actual: '<missing>' });
    } else {
      diffJson(expected[key], actual[key], childPtr, ignorePointers, diffs);
    }
  }

  return diffs;
}

function parseArgs(argv) {
  let repoPath = null;
  let rev = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rev') {
      rev = argv[++i];
    } else if (!arg.startsWith('-') && !repoPath) {
      repoPath = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!repoPath) {
    throw new Error('Usage: node scripts/verify-afterglow.mjs <afterglow-repo-path> [--rev <git-rev>]');
  }
  return { repoPath: path.resolve(repoPath), rev };
}

/**
 * Generates the staged §3 manifest and extracted hardcoded script/notes files inside
 * the temporary staging directory when the target afterglow revision does not yet contain them.
 */
async function stageManifestIfMissing(stagedDir, legacyCard, legacyCardFilename) {
  const manifestPath = path.join(stagedDir, 'bot.yaml');
  if (existsSync(manifestPath)) {
    // Ensure fixed timestamp for isolated archive without .git
    const raw = await readFile(manifestPath, 'utf8');
    const updated = /^\s*timestamp\s*:/m.test(raw)
      ? raw.replace(/^(\s*timestamp\s*:).*$/m, '$1 fixed:0')
      : `${raw.trimEnd()}\nbuild:\n  timestamp: fixed:0\n`;
    await writeFile(manifestPath, updated, 'utf8');
    return {
      cardFile: legacyCardFilename,
      loreFile: 'lorebook_export.json',
      regexFile: 'regex_export.json',
    };
  }

  const data = legacyCard.data;
  const risuai = data.extensions.risuai;

  // Extract hardcoded customScripts & creator_notes (§3) into staged files (JSON is valid YAML 1.2)
  const scriptsDir = path.join(stagedDir, 'bot', 'scripts');
  await mkdir(scriptsDir, { recursive: true });
  await writeFile(
    path.join(scriptsDir, '01-afterglow.yaml'),
    JSON.stringify(risuai.customScripts, null, 2),
    'utf8',
  );
  await writeFile(
    path.join(stagedDir, 'bot', 'Creator_Notes.html'),
    data.creator_notes,
    'utf8',
  );

  // Extract custom folder slots from legacy card entries (folder 01)
  const entries = data.character_book.entries;
  const folderEntries = entries.filter((e) => e.mode === 'folder');
  const firstFolderRef = folderEntries[0]?.keys?.[0];
  const customSlots = entries
    .filter((e) => e.mode === 'normal' && e.folder === firstFolderRef)
    .map((e) => e.name);

  // Derive folder definitions directly from legacy folder entries
  const folderIds = ['custom', 'system', 'world', 'factions', 'npcs', 'under_npcs', 'events'];
  const folders = folderEntries.map((fe, idx) => {
    const rawRef = fe.keys[0];
    const key = rawRef.replace(/^\uf000folder:/, '');
    const id = folderIds[idx] ?? `folder_${idx}`;
    const def = { id, name: fe.name, key };
    if (id === 'custom' && customSlots.length > 0) {
      def.slots = customSlots;
    }
    if (id === 'under_npcs') {
      def.toggleWrap = { outer: ['faction::tis::0'] };
    }
    return def;
  });

  // Find NPC List title from legacy entries (alwaysActive entry in npcs folder)
  const npcsFolderRef = folderEntries[4]?.keys?.[0];
  const npcListEntry = entries.find(
    (e) => e.mode === 'normal' && e.folder === npcsFolderRef && e.constant === true,
  );

  const manifest = {
    schemaVersion: 1,
    kind: 'card',
    id: 'afterglow-overlap',
    card: {
      name: data.name,
      nickname: data.nickname,
      version: data.character_version,
      creator: data.creator,
      tags: data.tags,
      description: { file: 'bot/Main_Description.md', trim: true },
      greetings: {
        files: 'bot/first_messages/*.md',
        sort: 'name',
        stripPattern: '^※※\\r?\\n?',
        trim: true,
      },
      creatorNotes: { file: 'bot/Creator_Notes.html' },
      toggles: { file: 'bot/Toggles.md', fence: 'risutoggle' },
      style: { files: ['bot/Style.css'], minify: 'afterglow-compat' },
    },
    folders,
    sources: [
      {
        id: 'sys_evt',
        files: 'bot/lorebook/System_and_Events.md',
        format: 'heading-blocks',
        ignoreHeadings: ['^\\[EVT-\\d+ ~ EVT-\\d+\\]'],
        rules: [
          {
            when: { title: '^\\[SYS-\\d+\\]\\s*' },
            folder: 'system',
            title: { strip: true },
            defaults: { order: 850 },
            force: { keys: [] },
          },
          {
            when: { title: '^EVT-\\d+:\\s*' },
            folder: 'events',
            title: { strip: true, prefix: '[이벤트] ' },
            defaults: { order: 500 },
            force: { alwaysActive: true, keys: [] },
          },
        ],
        unmatched: 'error',
      },
      {
        id: 'world_lore',
        files: 'bot/lorebook/World_Lore.md',
        format: 'heading-blocks',
        rules: [
          {
            when: { title: '^\\[(WLD|DEEP)-\\d+\\]\\s*' },
            folder: 'world',
            title: { strip: true },
            defaults: { order: 800 },
          },
          {
            when: { title: '^\\[(FAC|LOC)-\\d+\\]\\s*' },
            folder: 'factions',
            title: { strip: true },
            defaults: { order: 680 },
          },
        ],
        unmatched: 'error',
      },
      {
        id: 'npc_list',
        files: 'bot/lorebook/NPC_List.md',
        format: 'whole-file',
        stripPattern: { pattern: '^<!--.*?-->\\r?\\n', flags: 'gm' },
        folder: 'npcs',
        force: {
          title: npcListEntry?.name ?? 'NPC List',
          order: npcListEntry?.insertion_order ?? 800,
          alwaysActive: true,
        },
      },
      {
        id: 'npcs',
        files: 'bot/npcs/**/*.md',
        sort: 'name',
        format: 'heading-blocks',
        metaAliases: { 'trigger keys': 'keys' },
        rules: [
          {
            when: { path: '**/underground/**' },
            folder: 'under_npcs',
            title: { stripPattern: '^\\[\\d+\\]\\s*' },
          },
          {
            folder: 'npcs',
            title: { stripPattern: '^\\[\\d+\\]\\s*' },
          },
        ],
        defaults: { order: 780 },
        force: { alwaysActive: false },
      },
    ],
    transforms: {
      toggleWrap: { test: 'tis::0' },
    },
    scripts: [{ files: 'bot/scripts/*.yaml' }],
    build: { timestamp: 'fixed:0' },
    outputs: {
      card: legacyCardFilename,
      lorebook: 'lorebook_export.json',
      regex: 'regex_export.json',
    },
  };

  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return {
    cardFile: legacyCardFilename,
    loreFile: 'lorebook_export.json',
    regexFile: 'regex_export.json',
  };
}

async function main() {
  const { repoPath, rev } = parseArgs(process.argv.slice(2));
  if (!existsSync(TOME_BIN)) {
    throw new Error(`TOME CLI build not found at "${TOME_BIN}". Run "pnpm build" first.`);
  }

  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'tome-afterglow-parity-'));
  const stagedDir = path.join(tmpBase, 'staged');
  const tomeOutDir = path.join(tmpBase, 'tome-out');

  try {
    await mkdir(stagedDir, { recursive: true });
    await mkdir(tomeOutDir, { recursive: true });

    let revision = 'worktree';
    try {
      revision = execFileSync('git', ['rev-parse', '--short', rev ?? 'HEAD'], {
        cwd: repoPath,
        encoding: 'utf8',
      }).trim();
    } catch {
      // non-git directory
    }

    if (rev) {
      const tarBuf = execFileSync('git', ['archive', '--format=tar', rev], {
        cwd: repoPath,
        maxBuffer: 128 * 1024 * 1024,
      });
      execFileSync('tar', ['-xf', '-', '-C', stagedDir], { input: tarBuf });
    } else {
      await cp(path.join(repoPath, 'bot'), path.join(stagedDir, 'bot'), { recursive: true });
      if (existsSync(path.join(repoPath, 'bot.yaml'))) {
        await cp(path.join(repoPath, 'bot.yaml'), path.join(stagedDir, 'bot.yaml'));
      }
    }

    // 1. Run legacy build_risu.sh inside stagedDir
    execFileSync('bash', ['bot/build_risu.sh'], {
      cwd: stagedDir,
      stdio: 'pipe',
    });

    const legacyDistDir = path.join(stagedDir, 'dist');
    const distEntries = await readdir(legacyDistDir);
    const legacyCardFilename = distEntries.find(
      (f) => f.endsWith('.json') && f !== 'lorebook_export.json',
    );
    if (!legacyCardFilename) {
      throw new Error(`Legacy build produced no card JSON in ${legacyDistDir}`);
    }

    const legacyCard = JSON.parse(
      await readFile(path.join(legacyDistDir, legacyCardFilename), 'utf8'),
    );
    const legacyLore = JSON.parse(
      await readFile(path.join(legacyDistDir, 'lorebook_export.json'), 'utf8'),
    );
    const legacyRegex = {
      type: 'regex',
      data: legacyCard.data.extensions.risuai.customScripts,
    };

    // 2. Stage §3 manifest/extracted files if absent, then run `tome build`
    const outNames = await stageManifestIfMissing(stagedDir, legacyCard, legacyCardFilename);

    try {
      execFileSync(
        process.execPath,
        [TOME_BIN, 'build', '--target', stagedDir, '--out', tomeOutDir],
        {
          cwd: TOME_ROOT,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } catch (err) {
      console.error('tome build failed:');
      if (err.stdout) console.error(err.stdout.toString());
      if (err.stderr) console.error(err.stderr.toString());
      process.exitCode = 1;
      return;
    }

    const tomeCard = JSON.parse(await readFile(path.join(tomeOutDir, outNames.cardFile), 'utf8'));
    const tomeLore = JSON.parse(await readFile(path.join(tomeOutDir, outNames.loreFile), 'utf8'));
    const tomeRegex = JSON.parse(await readFile(path.join(tomeOutDir, outNames.regexFile), 'utf8'));

    // 3. Recursive structural comparison (§9.3)
    const cardDiffs = diffJson(
      legacyCard,
      tomeCard,
      '',
      new Set(['/data/creation_date', '/data/modification_date']),
    );
    const loreDiffs = diffJson(legacyLore, tomeLore);
    const regexDiffs = diffJson(legacyRegex, tomeRegex);

    const legacyCount = legacyLore.data.length;
    const tomeCount = tomeLore.data.length;
    const legacyScriptsCount = legacyRegex.data.length;
    const tomeScriptsCount = tomeRegex.data.length;

    console.log(`=== Afterglow Parity Verification (§9.3) ===`);
    console.log(`Revision: ${revision}`);
    console.log(`Lorebook entries: legacy=${legacyCount}, tome=${tomeCount}`);
    console.log(`Regex scripts:    legacy=${legacyScriptsCount}, tome=${tomeScriptsCount}`);
    console.log(
      `Diffs: card=${cardDiffs.length}, lorebook=${loreDiffs.length}, regex=${regexDiffs.length}`,
    );

    const reportDiffs = (label, diffs) => {
      for (const d of diffs.slice(0, 20)) {
        console.error(
          `  [${label}] ${d.pointer}\n    expected: ${JSON.stringify(d.expected)}\n    actual:   ${JSON.stringify(d.actual)}`,
        );
      }
      if (diffs.length > 20) {
        console.error(`  [${label}] ... and ${diffs.length - 20} more difference(s)`);
      }
    };

    if (cardDiffs.length > 0 || loreDiffs.length > 0 || regexDiffs.length > 0) {
      reportDiffs('card', cardDiffs);
      reportDiffs('lorebook', loreDiffs);
      reportDiffs('regex', regexDiffs);
      process.exitCode = 1;
    } else {
      console.log('PASS: Zero structural differences across card, lorebook, and regex exports.');
    }
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
}

await main();
