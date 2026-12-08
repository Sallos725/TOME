import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { importRisuPackageToFiles, parseManifest } from '@tome/core';
import { getLocalTomeConfigDir } from './ai-config.js';

const execFileAsync = promisify(execFile);

export interface StoredWorkspaceEntry {
  path: string;
  name?: string;
  lastOpenedAt: string;
}

export interface WorkspaceListItem {
  path: string;
  name: string;
  exists: boolean;
  hasManifest: boolean;
  isCurrent: boolean;
  lastOpenedAt: string;
}

export interface InitWorkspaceRequest {
  directory: string;
  id: string;
  name: string;
  initGit?: boolean;
}

export interface ImportWorkspacePackageRequest {
  filename: string;
  bytes: Uint8Array;
  directory?: string;
  idOverride?: string;
  force?: boolean;
  initGit?: boolean;
}

type ImportedProjectResult = ReturnType<typeof importRisuPackageToFiles>;

export interface ImportWorkspacePackageResult {
  path: string;
  id: string;
  name: string;
  kind: ImportedProjectResult['kind'];
  summary: ImportedProjectResult['summary'];
}

export function getDefaultImportBaseDir(): string {
  return path.join(getLocalTomeConfigDir(), 'workspaces');
}

function getWorkspacesFilePath(): string {
  return path.join(getLocalTomeConfigDir(), 'workspaces.json');
}

async function readStoredWorkspaces(): Promise<StoredWorkspaceEntry[]> {
  try {
    const raw = await readFile(getWorkspacesFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as { workspaces?: StoredWorkspaceEntry[] };
    return Array.isArray(parsed.workspaces) ? parsed.workspaces : [];
  } catch {
    return [];
  }
}

async function writeStoredWorkspaces(entries: StoredWorkspaceEntry[]): Promise<void> {
  const dir = getLocalTomeConfigDir();
  await mkdir(dir, { recursive: true });
  await writeFile(
    getWorkspacesFilePath(),
    `${JSON.stringify({ workspaces: entries }, null, 2)}\n`,
    'utf8',
  );
}

export async function registerWorkspacePath(
  dirPath: string,
  name?: string,
): Promise<StoredWorkspaceEntry[]> {
  const abs = path.resolve(dirPath);
  const existing = await readStoredWorkspaces();
  const now = new Date().toISOString();
  const filtered = existing.filter((e) => path.resolve(e.path) !== abs);
  const next: StoredWorkspaceEntry[] = [
    { path: abs, ...(name ? { name } : {}), lastOpenedAt: now },
    ...filtered,
  ].slice(0, 30);
  await writeStoredWorkspaces(next);
  return next;
}

export async function removeWorkspacePath(dirPath: string): Promise<StoredWorkspaceEntry[]> {
  const abs = path.resolve(dirPath);
  const existing = await readStoredWorkspaces();
  const next = existing.filter((e) => path.resolve(e.path) !== abs);
  await writeStoredWorkspaces(next);
  return next;
}

export async function listWorkspaces(currentTargetDir: string): Promise<WorkspaceListItem[]> {
  const absCurrent = path.resolve(currentTargetDir);
  const stored = await readStoredWorkspaces();
  const hasCurrent = stored.some((s) => path.resolve(s.path) === absCurrent);
  const list = hasCurrent
    ? stored
    : [{ path: absCurrent, lastOpenedAt: new Date().toISOString() }, ...stored];

  const enriched: WorkspaceListItem[] = [];
  for (const item of list) {
    const abs = path.resolve(item.path);
    const exists = existsSync(abs);
    const manifestPath = path.join(abs, 'bot.yaml');
    const hasManifest = exists && existsSync(manifestPath);

    let name = item.name || path.basename(abs);
    if (hasManifest) {
      try {
        const raw = await readFile(manifestPath, 'utf8');
        const parsed = parseManifest(raw, 'bot.yaml');
        if (parsed.manifest?.card.name) {
          name = parsed.manifest.card.name;
        }
      } catch {
        // keep fallback name
      }
    }

    enriched.push({
      path: abs,
      name,
      exists,
      hasManifest,
      isCurrent: abs === absCurrent,
      lastOpenedAt: item.lastOpenedAt,
    });
  }

  return enriched;
}

/**
 * Scaffolds a clean starter TOME bot workspace (bot.yaml, AGENTS.md, skills.md, description,
 * greeting, style CSS, first frontmatter lore entry, and optional `git init`).
 */
export async function initStarterWorkspace(
  req: InitWorkspaceRequest,
): Promise<{ path: string; name: string }> {
  const absDir = path.resolve(req.directory.trim());
  const id = req.id.trim();
  const name = req.name.trim();
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw new Error('Project ID must contain only letters, digits, ".", "_", or "-"');
  }
  if (!name) {
    throw new Error('Bot name must be non-empty');
  }
  if (existsSync(path.join(absDir, 'bot.yaml'))) {
    throw new Error(`Directory "${absDir}" already contains a bot.yaml`);
  }

  await mkdir(path.join(absDir, 'bot', 'first_messages'), { recursive: true });
  await mkdir(path.join(absDir, 'bot', 'lore'), { recursive: true });
  await mkdir(path.join(absDir, 'bot', 'scripts'), { recursive: true });
  await mkdir(path.join(absDir, 'world'), { recursive: true });
  await mkdir(path.join(absDir, 'docs', 'adr'), { recursive: true });

  const botYaml = `schemaVersion: 1
kind: card
id: ${id}
card:
  name: ${JSON.stringify(name)}
  version: "v0.1"
  creator: ""
  tags: [Korean]
  description: { file: bot/Main_Description.md, trim: true }
  greetings:
    files: bot/first_messages/*.md
    sort: name
    trim: true
  toggles: { file: bot/Toggles.md, fence: risutoggle }
  style: { files: [bot/Style.css], minify: none }
folders:
  - id: world
    name: "01. 세계관"
  - id: characters
    name: "02. 캐릭터"
sources:
  - id: lore
    files: bot/lore/*.md
    format: frontmatter
    defaults: { order: 600 }
scripts:
  - files: bot/scripts/*.yaml
build:
  timestamp: ${req.initGit ? 'git' : 'fixed:0'}
`;

  await writeFile(path.join(absDir, 'bot.yaml'), botYaml, 'utf8');
  await writeFile(
    path.join(absDir, 'bot', 'Main_Description.md'),
    `# ${name}\n\n여기에 캐릭터 카드의 메인 설명을 작성하세요.\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'bot', 'first_messages', '01.md'),
    `안녕하세요. ${name}의 첫 번째 인사말입니다.\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'bot', 'Toggles.md'),
    `\`\`\`risutoggle\n=기본 설정=group\nmode=진행 톤=select=균형(기본),시리어스,일상\n==groupEnd\n\`\`\`\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'bot', 'Style.css'),
    `.status-box {\n  padding: 10px 14px;\n  border: 1px solid #3a4661;\n  border-radius: 8px;\n  background: #171c26;\n}\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'bot', 'scripts', '01-main.yaml'),
    `[]\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'bot', 'lore', '01-intro.md'),
    `---\nid: intro\nname: "기본 세계관"\nfolder: world\nkeys: [세계관, 소개]\norder: 700\nalwaysActive: true\n---\n${name}의 핵심 설정입니다.\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'world', '00_World_Bible.md'),
    `# ${name} — World Bible (SSOT)\n\n세계관과 규칙의 단일 진실의 원천 문서입니다.\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'AGENTS.md'),
    `# AGENTS.md — ${name}\n\n- Git 마크다운과 \`bot.yaml\`이 SSOT입니다.\n- 중요한 결정은 \`docs/adr/NNNN-제목.md\`로 기록합니다.\n- 수정 후 \`tome check\`와 \`tome build\`로 검증합니다.\n`,
    'utf8',
  );
  await writeFile(
    path.join(absDir, 'skills.md'),
    `# skills.md — ${name} RisuAI 제작 체크리스트

이 파일은 Git으로 추적되는 **프로젝트 전용 제작 스킬 문서**입니다.

## 핵심 RisuAI 문법 규칙
- **로어북 데코레이터**: \`@@depth N\`, \`@@role system|user|assistant\`, \`@@dont_activate\`, \`@@exclude_keys\` 등은 반드시 로어북 본문 **최상단**에 배치합니다.
- **CBS 조건문**: \`{{#when::...}}...{{:else}}...{{/when}}\` 짝을 반드시 맞춥니다. \`{{setvar}}\`은 메시지 본문에서만 동작하며 정규식 \`out\`에서는 실행되지 않습니다.
- **정규식 스크립트**: \`flag\` 필드(단수형), JS \`RegExp\` 문법을 사용합니다 (\`editdisplay\`, \`editoutput\`, \`editinput\`, \`editprocess\`, \`edittrans\`).
- **커스텀 토글 그룹**: \`=그룹이름=group\` ... \`==groupEnd\` (앞의 \`=\` 필수), 기본변수는 \`키=값\` 형식.
- **한국어 용어**: "자캐" 대신 **"페소"** 또는 **"페르소나"**를 사용합니다.

## 프로젝트 전용 규칙 (자유 기입)
- 상태창 HTML/CSS 클래스 prefix: \`.status-box\`
- 문체 / 세계관 톤: (여기에 프로젝트 고유 지침을 추가하세요)
`,
    'utf8',
  );
  await writeFile(path.join(absDir, '.gitignore'), `dist/\n`, 'utf8');

  if (req.initGit) {
    await execFileAsync('git', ['init'], { cwd: absDir });
    await execFileAsync('git', ['add', '.'], { cwd: absDir });
    await execFileAsync('git', ['commit', '-m', `chore: initialize ${name} bot workspace`], {
      cwd: absDir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'TOME Studio',
        GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'studio@tome.local',
        GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'TOME Studio',
        GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'studio@tome.local',
      },
    });
  }

  await registerWorkspacePath(absDir, name);
  return { path: absDir, name };
}

function pickAvailableImportDir(baseDir: string, slug: string): string {
  const safeSlug = slug.replace(/[^A-Za-z0-9._-]/g, '-') || 'imported-bot';
  let candidate = path.join(baseDir, safeSlug);
  let suffix = 2;
  while (existsSync(path.join(candidate, 'bot.yaml')) && suffix < 1000) {
    candidate = path.join(baseDir, `${safeSlug}-${suffix}`);
    suffix++;
  }
  return candidate;
}

function assertInsideImportDest(rootDir: string, rel: string): string {
  const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const abs = path.resolve(rootDir, normalized);
  if (abs !== rootDir && !abs.startsWith(`${rootDir}${path.sep}`)) {
    throw new Error(`Unsafe relative path in package: "${rel}"`);
  }
  return abs;
}

/**
 * Imports a RisuAI package (.charx, .module.charx, .risum, or CCv3 .json) into a
 * Git-native TOME Markdown workspace and registers it in ~/.tome/workspaces.json.
 */
export async function importPackageToWorkspace(
  req: ImportWorkspacePackageRequest,
): Promise<ImportWorkspacePackageResult> {
  const filename = req.filename.trim();
  if (!filename) {
    throw new Error('Missing package filename');
  }
  if (!req.bytes || req.bytes.byteLength === 0) {
    throw new Error('Uploaded package file is empty');
  }

  const imported = importRisuPackageToFiles({
    filename,
    bytes: req.bytes,
    idOverride: req.idOverride?.trim() || undefined,
  });

  const explicitDir = req.directory?.trim();
  const absDir = explicitDir
    ? path.resolve(explicitDir)
    : pickAvailableImportDir(getDefaultImportBaseDir(), imported.id);

  if (!req.force && existsSync(path.join(absDir, 'bot.yaml'))) {
    throw new Error(`Directory "${absDir}" already contains a bot.yaml. Enable overwrite or choose another directory.`);
  }

  await mkdir(absDir, { recursive: true });
  for (const [rel, content] of Object.entries(imported.textFiles)) {
    const abs = assertInsideImportDest(absDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
  for (const [rel, bytes] of Object.entries(imported.binaryFiles)) {
    const abs = assertInsideImportDest(absDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, bytes);
  }

  if (req.initGit && !existsSync(path.join(absDir, '.git'))) {
    try {
      await execFileAsync('git', ['init'], { cwd: absDir });
      await execFileAsync('git', ['add', '.'], { cwd: absDir });
      await execFileAsync(
        'git',
        ['commit', '-m', `chore: import ${imported.kind} "${imported.name}" from ${path.basename(filename)}`],
        {
          cwd: absDir,
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'TOME Studio',
            GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'studio@tome.local',
            GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'TOME Studio',
            GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'studio@tome.local',
          },
        },
      );
    } catch {
      // Git binary may be unavailable on fresh Windows machines; imported workspace still works
    }
  }

  await registerWorkspacePath(absDir, imported.name);
  return {
    path: absDir,
    id: imported.id,
    name: imported.name,
    kind: imported.kind,
    summary: imported.summary,
  };
}
