import type { Diagnostic, InternalDiagnostic } from './types.js';

export function compareCodePoint(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function basenameOf(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export function stemOf(relPath: string): string {
  const base = basenameOf(relPath);
  const idx = base.lastIndexOf('.');
  return idx <= 0 ? base : base.slice(0, idx);
}

export function comparePaths(a: string, b: string, sort: 'path' | 'name'): number {
  const na = normalizeRelPath(a);
  const nb = normalizeRelPath(b);
  if (sort === 'name') {
    const cmpBase = compareCodePoint(basenameOf(na), basenameOf(nb));
    if (cmpBase !== 0) return cmpBase;
  }
  return compareCodePoint(na, nb);
}

export function isSingleFilenameComponent(value: string): boolean {
  if (!value || value.trim().length === 0) return false;
  if (value === '.' || value === '..') return false;
  if (value.includes('/') || value.includes('\\') || value.includes('\0')) return false;
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  return true;
}

export function encodeUidComponent(value: string): string {
  return encodeURIComponent(value);
}

export function encodeUidPath(relPath: string): string {
  return normalizeRelPath(relPath)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function sortDiagnostics<T extends Diagnostic>(diags: T[]): T[] {
  return [...diags].sort((a, b) => {
    const f = compareCodePoint(a.file, b.file);
    if (f !== 0) return f;
    if (a.line !== b.line) return a.line - b.line;
    const colA = a.column ?? 0;
    const colB = b.column ?? 0;
    if (colA !== colB) return colA - colB;
    const c = compareCodePoint(a.code, b.code);
    if (c !== 0) return c;
    return compareCodePoint(a.message, b.message);
  });
}

export function stripInternalDiagnostic(d: InternalDiagnostic): Diagnostic {
  const out: Diagnostic = {
    code: d.code,
    severity: d.severity,
    message: d.message,
    file: d.file,
    line: d.line,
  };
  if (d.column !== undefined) out.column = d.column;
  if (d.entryUid !== undefined) out.entryUid = d.entryUid;
  if (d.provenance !== undefined) out.provenance = d.provenance;
  if (d.hint !== undefined) out.hint = d.hint;
  if (d.related !== undefined && d.related.length > 0) out.related = d.related;
  return out;
}

export function summarizeDiagnostics(diags: Diagnostic[]): {
  error: number;
  warn: number;
  info: number;
} {
  let error = 0;
  let warn = 0;
  let info = 0;
  for (const d of diags) {
    if (d.severity === 'error') error++;
    else if (d.severity === 'warn') warn++;
    else info++;
  }
  return { error, warn, info };
}
