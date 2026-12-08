import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeRelPath } from '@tome/core';
import { computeLineDiff, type FileDiffSummary } from './diff.js';
import { assertInsideWorkspace } from './writeback.js';

const execFileAsync = promisify(execFile);

export interface GitChangedFile {
  path: string;
  status: string; // M, A, D, R, ??
  diff: FileDiffSummary;
}

export interface GitStatusResponse {
  isGitRepo: boolean;
  branch: string;
  clean: boolean;
  changedFiles: GitChangedFile[];
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
}

export interface GitCommitDetail extends GitCommitSummary {
  files: Array<{
    path: string;
    status: string;
    diff: FileDiffSummary;
  }>;
}

export interface GitWorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isCurrent: boolean;
}

async function runGit(
  cwd: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
  });
}

async function isInsideGitRepo(targetDir: string): Promise<boolean> {
  try {
    const res = await runGit(targetDir, ['rev-parse', '--is-inside-work-tree']);
    return res.stdout.trim() === 'true';
  } catch {
    return false;
  }
}

async function gitShowFile(cwd: string, revSpec: string): Promise<string | null> {
  try {
    const res = await runGit(cwd, ['show', revSpec]);
    return res.stdout;
  } catch {
    return null;
  }
}

export async function getGitStatus(targetDir: string): Promise<GitStatusResponse> {
  const absTarget = path.resolve(targetDir);
  if (!(await isInsideGitRepo(absTarget))) {
    return { isGitRepo: false, branch: '', clean: true, changedFiles: [] };
  }

  let branch = '(detached)';
  try {
    const br = await runGit(absTarget, ['symbolic-ref', '--short', 'HEAD']);
    branch = br.stdout.trim() || '(detached)';
  } catch {
    try {
      const rev = await runGit(absTarget, ['rev-parse', '--short', 'HEAD']);
      branch = rev.stdout.trim() || '(unborn)';
    } catch {
      branch = '(unborn)';
    }
  }

  const st = await runGit(absTarget, ['status', '--porcelain=v1', '-uall']);
  const rawLines = st.stdout
    .split(/\r?\n/)
    .filter((l) => l.length >= 4);

  const changedFiles: GitChangedFile[] = [];

  for (const line of rawLines.slice(0, 40)) {
    const xy = line.slice(0, 2);
    let rawPath = line.slice(3).trim();
    if (rawPath.includes(' -> ')) {
      rawPath = rawPath.split(' -> ').pop()!.trim();
    }
    if (rawPath.startsWith('"') && rawPath.endsWith('"')) {
      rawPath = rawPath.slice(1, -1);
    }
    const relPath = normalizeRelPath(rawPath);
    const status = xy === '??' ? '??' : xy.trim() || 'M';

    let beforeText: string | null = null;
    if (status !== '??' && status !== 'A') {
      beforeText = await gitShowFile(absTarget, `HEAD:${relPath}`);
    }

    let afterText = '';
    if (!status.includes('D')) {
      try {
        afterText = await readFile(path.join(absTarget, relPath), 'utf8');
      } catch {
        afterText = '';
      }
    }

    changedFiles.push({
      path: relPath,
      status,
      diff: computeLineDiff(relPath, beforeText, afterText),
    });
  }

  return {
    isGitRepo: true,
    branch,
    clean: changedFiles.length === 0,
    changedFiles,
  };
}

export async function getGitLog(
  targetDir: string,
  limit = 30,
): Promise<{ isGitRepo: boolean; commits: GitCommitSummary[] }> {
  const absTarget = path.resolve(targetDir);
  if (!(await isInsideGitRepo(absTarget))) {
    return { isGitRepo: false, commits: [] };
  }

  try {
    const res = await runGit(absTarget, [
      'log',
      `-${Math.max(1, Math.min(100, limit))}`,
      '--format=%H%x00%h%x00%s%x00%an%x00%aI',
    ]);
    const commits: GitCommitSummary[] = [];
    for (const line of res.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [hash, shortHash, subject, author, date] = line.split('\u0000');
      if (hash && shortHash) {
        commits.push({
          hash,
          shortHash,
          subject: subject ?? '',
          author: author ?? '',
          date: date ?? '',
        });
      }
    }
    return { isGitRepo: true, commits };
  } catch {
    // Repo with zero commits yet
    return { isGitRepo: true, commits: [] };
  }
}

export async function getGitCommitDetail(
  targetDir: string,
  hash: string,
): Promise<GitCommitDetail> {
  if (!/^[0-9a-f]{4,40}$/i.test(hash)) {
    throw new Error(`Invalid commit hash "${hash}"`);
  }
  const absTarget = path.resolve(targetDir);
  const meta = await runGit(absTarget, [
    'show',
    '-s',
    '--format=%H%x00%h%x00%s%x00%an%x00%aI',
    hash,
  ]);
  const [fullHash, shortHash, subject, author, date] = meta.stdout.trim().split('\u0000');
  if (!fullHash || !shortHash) {
    throw new Error(`Commit "${hash}" not found`);
  }

  const tree = await runGit(absTarget, [
    'diff-tree',
    '--no-commit-id',
    '--name-status',
    '-r',
    '--root',
    fullHash,
  ]);

  const files: GitCommitDetail['files'] = [];
  const lines = tree.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
  for (const line of lines.slice(0, 30)) {
    const parts = line.split('\t');
    const status = parts[0]!.trim();
    const relPath = normalizeRelPath(parts[parts.length - 1]!.trim());
    const oldPath = parts.length >= 3 ? normalizeRelPath(parts[1]!.trim()) : relPath;

    const beforeText = status.startsWith('A')
      ? null
      : await gitShowFile(absTarget, `${fullHash}^:${oldPath}`);
    const afterText = status.startsWith('D')
      ? ''
      : (await gitShowFile(absTarget, `${fullHash}:${relPath}`)) ?? '';

    files.push({
      path: relPath,
      status,
      diff: computeLineDiff(relPath, beforeText, afterText),
    });
  }

  return {
    hash: fullHash,
    shortHash,
    subject: subject ?? '',
    author: author ?? '',
    date: date ?? '',
    files,
  };
}

export async function listGitWorktrees(
  targetDir: string,
): Promise<{ isGitRepo: boolean; worktrees: GitWorktreeInfo[] }> {
  const absTarget = path.resolve(targetDir);
  if (!(await isInsideGitRepo(absTarget))) {
    return { isGitRepo: false, worktrees: [] };
  }
  try {
    const out = await runGit(absTarget, ['worktree', 'list', '--porcelain']);
    const blocks = out.stdout.split(/\r?\n\r?\n/).filter((b) => b.trim().length > 0);
    const worktrees: GitWorktreeInfo[] = [];
    for (const block of blocks) {
      let wtPath = '';
      let head = '';
      let branch = '(detached)';
      let isBare = false;
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim();
        else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length).trim().slice(0, 7);
        else if (line.startsWith('branch ')) {
          branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
        } else if (line.trim() === 'bare') {
          isBare = true;
        }
      }
      if (!wtPath || isBare) continue;
      const resolvedWt = path.resolve(wtPath);
      worktrees.push({
        path: resolvedWt,
        head,
        branch,
        isCurrent: resolvedWt === absTarget,
      });
    }
    return { isGitRepo: true, worktrees };
  } catch {
    return { isGitRepo: true, worktrees: [] };
  }
}

export async function commitGitChanges(
  targetDir: string,
  files: string[],
  message: string,
): Promise<{ hash: string; shortHash: string; message: string }> {
  const absTarget = path.resolve(targetDir);
  if (!(await isInsideGitRepo(absTarget))) {
    throw new Error('Target directory is not a Git repository');
  }
  const trimmedMsg = message.trim();
  if (!trimmedMsg) {
    throw new Error('Commit message must be non-empty');
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Select at least one file to commit');
  }

  const safePaths = files.map((f) => assertInsideWorkspace(absTarget, f).relPath);
  await runGit(absTarget, ['add', '--', ...safePaths]);
  await runGit(absTarget, ['commit', '-m', trimmedMsg]);

  const head = await runGit(absTarget, ['rev-parse', 'HEAD', '--short', 'HEAD']);
  const [hash, shortHash] = head.stdout.trim().split(/\r?\n/);
  return {
    hash: hash ?? '',
    shortHash: shortHash ?? (hash?.slice(0, 7) ?? ''),
    message: trimmedMsg,
  };
}
