export interface CbsEvalContext {
  toggles: Record<string, string>;
  variables: Record<string, string>;
  tempVars?: Record<string, string>;
  userName?: string;
  charName?: string;
  rng?: () => number;
}

export interface CbsEvalResult {
  text: string;
  unevaluated: string[];
}

/**
 * Deterministic mulberry32 PRNG for repeatable seeded CBS & probe evaluation.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeCbsTagName(name: string): string {
  return name.toLowerCase().replace(/[_\-\s]/g, '');
}

function isCbsTruthy(val: string | undefined): boolean {
  return val === '1' || val === 'true';
}

function stripLeadingDecoratorLines(text: string): string {
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i]!.startsWith('@@')) {
    i++;
  }
  return lines.slice(i).join('\n');
}

/**
 * Find the matching `}}` for a `{{` starting at `startIdx`, accounting for nested `{{...}}`.
 */
function findMatchingClose(text: string, startIdx: number): number {
  let depth = 0;
  for (let i = startIdx; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') {
      depth++;
      i++;
    } else if (text[i] === '}' && text[i + 1] === '}') {
      depth--;
      if (depth === 0) return i;
      i++;
    }
  }
  return -1;
}

/**
 * Split a CBS tag body by top-level `::`, ignoring `::` inside nested `{{...}}`.
 */
export function splitCbsArgs(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '{' && inner[i + 1] === '{') {
      depth++;
      i++;
    } else if (inner[i] === '}' && inner[i + 1] === '}') {
      if (depth > 0) depth--;
      i++;
    } else if (depth === 0 && inner[i] === ':' && inner[i + 1] === ':') {
      parts.push(inner.slice(start, i));
      start = i + 2;
      i++;
    }
  }
  parts.push(inner.slice(start));
  return parts;
}

const BLOCK_OPEN_NAMES = new Set([
  '#when',
  '#each',
  '#escape',
  '#func',
  '#code',
  '#pure',
  '#puredisplay',
  '#if',
  '#ifpure',
]);

function extractTagKind(inner: string): { kind: 'open' | 'close' | 'else' | 'inline'; name: string; rawHead: string } {
  const trimmed = inner.trim();
  if (trimmed === ':else') {
    return { kind: 'else', name: ':else', rawHead: ':else' };
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const rest = trimmed.slice(1).trim();
    return { kind: 'close', name: normalizeCbsTagName(rest), rawHead: trimmed };
  }
  // Extract first token before `::` or whitespace
  const m = /^(#[A-Za-z0-9_\-\s]+?)(?=::|\s|$)/.exec(trimmed);
  if (m) {
    const norm = normalizeCbsTagName(m[1]!);
    if (BLOCK_OPEN_NAMES.has(norm)) {
      return { kind: 'open', name: norm, rawHead: m[1]! };
    }
  }
  const firstPart = splitCbsArgs(inner)[0] ?? '';
  return { kind: 'inline', name: normalizeCbsTagName(firstPart), rawHead: firstPart };
}

/**
 * Evaluate `#when` condition tokens using RisuAI's right-to-left operator semantics.
 */
function evaluateWhenCondition(
  rawTokens: string[],
  ctx: CbsEvalContext,
  tempVars: Record<string, string>,
  rng: () => number,
  unevaluated: string[],
): { result: boolean; keep: boolean; legacy: boolean } {
  const tokens = rawTokens.map((t) =>
    evalCbsInternal(t, ctx, tempVars, rng, unevaluated).trim(),
  );

  let keep = false;
  let legacy = false;
  let idx = 0;

  while (idx < tokens.length) {
    const lower = tokens[idx]!.toLowerCase();
    if (lower === 'keep') {
      keep = true;
      idx++;
    } else if (lower === 'legacy') {
      legacy = true;
      idx++;
    } else {
      break;
    }
  }

  const expr = tokens.slice(idx);
  if (expr.length === 0) {
    return { result: false, keep, legacy };
  }

  const getVar = (k: string): string => ctx.variables[k] ?? 'null';
  const getToggle = (k: string): string => ctx.toggles[k] ?? '0';

  // Split expression into boolean clauses separated by 'and' / 'or'
  const clauses: Array<string[]> = [];
  const logicalOps: Array<'and' | 'or'> = [];
  let current: string[] = [];

  for (const tok of expr) {
    const lower = tok.toLowerCase();
    if ((lower === 'and' || lower === 'or') && current.length > 0) {
      clauses.push(current);
      logicalOps.push(lower);
      current = [];
    } else {
      current.push(tok);
    }
  }
  clauses.push(current);

  const evalClause = (c: string[]): boolean => {
    if (c.length === 0) return false;
    // Handle leading unary `not`
    if (c[0]!.toLowerCase() === 'not') {
      return !evalClause(c.slice(1));
    }
    if (c.length === 1) {
      return isCbsTruthy(c[0]);
    }
    const firstLower = c[0]!.toLowerCase();
    if (c.length === 2) {
      if (firstLower === 'var') {
        return isCbsTruthy(getVar(c[1]!));
      }
      if (firstLower === 'toggle') {
        return isCbsTruthy(getToggle(c[1]!));
      }
      return isCbsTruthy(c[0]);
    }
    // 3+ tokens: binary comparison A op B
    const left = c[0]!;
    const op = c[1]!.toLowerCase();
    const right = c[2]!;
    switch (op) {
      case 'is':
        return left === right;
      case 'isnot':
        return left !== right;
      case '>':
        return Number(left) > Number(right);
      case '<':
        return Number(left) < Number(right);
      case '>=':
        return Number(left) >= Number(right);
      case '<=':
        return Number(left) <= Number(right);
      case 'vis':
        return getVar(left) === right;
      case 'visnot':
        return getVar(left) !== right;
      case 'tis':
        return getToggle(left) === right;
      case 'tisnot':
        return getToggle(left) !== right;
      default:
        return isCbsTruthy(left);
    }
  };

  // Evaluate right-to-left without precedence between `and` and `or` (matching RisuAI)
  let acc = evalClause(clauses[clauses.length - 1]!);
  for (let i = logicalOps.length - 1; i >= 0; i--) {
    const lhs = evalClause(clauses[i]!);
    const op = logicalOps[i]!;
    acc = op === 'and' ? lhs && acc : lhs || acc;
  }

  return { result: acc, keep, legacy };
}

function evalDice(spec: string, rng: () => number): string | null {
  const trimmed = spec.trim();
  const single = /^(\d+)$/.exec(trimmed);
  if (single) {
    const sides = Number(single[1]);
    if (sides <= 0) return '0';
    return String(Math.floor(rng() * sides) + 1);
  }
  const multi = /^(\d+)[dD](\d+)$/.exec(trimmed);
  if (multi) {
    const count = Number(multi[1]);
    const sides = Number(multi[2]);
    if (count <= 0 || sides <= 0 || count > 1000) return '0';
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += Math.floor(rng() * sides) + 1;
    }
    return String(sum);
  }
  return null;
}

function evalCbsInternal(
  input: string,
  ctx: CbsEvalContext,
  tempVars: Record<string, string>,
  rng: () => number,
  unevaluated: string[],
): string {
  // Replace shorthand angle-bracket aliases before CBS parsing (matching RisuAI §0)
  const text = input
    .replace(/<user>/gi, '{{user}}')
    .replace(/<char>/gi, '{{char}}')
    .replace(/<bot>/gi, '{{char}}');

  let out = '';
  let i = 0;

  while (i < text.length) {
    const openIdx = text.indexOf('{{', i);
    if (openIdx === -1) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, openIdx);
    const closeIdx = findMatchingClose(text, openIdx);
    if (closeIdx === -1) {
      out += text.slice(openIdx);
      break;
    }

    const rawTag = text.slice(openIdx, closeIdx + 2);
    const inner = text.slice(openIdx + 2, closeIdx);
    const tagInfo = extractTagKind(inner);

    if (tagInfo.kind === 'open' && tagInfo.name === '#when') {
      // Find matching close and optional top-level {{:else}}
      let depth = 1;
      let scan = closeIdx + 2;
      let elseStart = -1;
      let elseEnd = -1;
      let blockCloseStart = -1;
      let blockCloseEnd = -1;

      while (scan < text.length) {
        const nextOpen = text.indexOf('{{', scan);
        if (nextOpen === -1) break;
        const nextClose = findMatchingClose(text, nextOpen);
        if (nextClose === -1) break;
        const subInner = text.slice(nextOpen + 2, nextClose);
        const subInfo = extractTagKind(subInner);
        if (subInfo.kind === 'open') {
          depth++;
        } else if (subInfo.kind === 'close') {
          depth--;
          if (depth === 0) {
            blockCloseStart = nextOpen;
            blockCloseEnd = nextClose + 2;
            break;
          }
        } else if (subInfo.kind === 'else' && depth === 1 && elseStart === -1) {
          elseStart = nextOpen;
          elseEnd = nextClose + 2;
        }
        scan = nextClose + 2;
      }

      if (blockCloseStart === -1) {
        // Unclosed #when block: preserve as opaque
        unevaluated.push(rawTag);
        out += rawTag;
        i = closeIdx + 2;
        continue;
      }

      const headerParts = splitCbsArgs(inner);
      // headerParts[0] is "#when" (or "#when arg" if space-separated)
      let condTokens = headerParts.slice(1);
      if (condTokens.length === 0) {
        const spaceRest = inner.trim().slice(tagInfo.rawHead.length).trim();
        if (spaceRest.length > 0) {
          condTokens = [spaceRest];
        }
      }

      const cond = evaluateWhenCondition(condTokens, ctx, tempVars, rng, unevaluated);

      let trueBranch: string;
      let falseBranch: string | null = null;
      if (elseStart !== -1 && !cond.legacy) {
        trueBranch = text.slice(closeIdx + 2, elseStart);
        falseBranch = text.slice(elseEnd, blockCloseStart);
      } else {
        trueBranch = text.slice(closeIdx + 2, blockCloseStart);
      }

      const trimBranch = (b: string): string => {
        if (cond.keep) return b;
        if (cond.legacy) {
          return b.trim();
        }
        return b
          .replace(/^(?:[ \t]*\r?\n)+/, '')
          .replace(/(?:\r?\n[ \t]*)+$/, '');
      };

      const selected = cond.result ? trueBranch : (falseBranch ?? '');
      const selectedTrimmed = trimBranch(selected);
      if (selectedTrimmed.length > 0) {
        out += evalCbsInternal(selectedTrimmed, ctx, tempVars, rng, unevaluated);
      }

      i = blockCloseEnd;
      continue;
    }

    if (tagInfo.kind === 'open') {
      // Unsupported block tag (#each, #func, #escape, #code, #puredisplay, #if, etc.):
      // Preserve verbatim as opaque token and mark unevaluated.
      unevaluated.push(rawTag);
      out += rawTag;
      i = closeIdx + 2;
      continue;
    }

    // Inline tag
    const parts = splitCbsArgs(inner);
    const name = normalizeCbsTagName(parts[0] ?? '');
    const evalArg = (idx: number): string =>
      parts[idx] !== undefined
        ? evalCbsInternal(parts[idx]!, ctx, tempVars, rng, unevaluated)
        : '';

    switch (name) {
      case 'user':
        out += ctx.userName ?? 'User';
        break;
      case 'char':
      case 'bot':
        out += ctx.charName ?? 'Character';
        break;
      case 'getvar': {
        const varName = evalArg(1).trim();
        out += ctx.variables[varName] ?? 'null';
        break;
      }
      case 'getglobalvar': {
        const varName = evalArg(1).trim();
        if (varName.startsWith('toggle_')) {
          const toggleKey = varName.slice('toggle_'.length);
          out += ctx.toggles[toggleKey] ?? '0';
        } else {
          out += ctx.variables[varName] ?? 'null';
        }
        break;
      }
      case 'tempvar': {
        const varName = evalArg(1).trim();
        out += tempVars[varName] ?? '';
        break;
      }
      case 'settempvar': {
        const varName = evalArg(1).trim();
        const varVal = evalArg(2);
        tempVars[varName] = varVal;
        break;
      }
      case 'roll':
      case 'dice': {
        const spec = evalArg(1);
        const rolled = evalDice(spec, rng);
        if (rolled !== null) {
          out += rolled;
        } else {
          unevaluated.push(rawTag);
          out += rawTag;
        }
        break;
      }
      case 'random': {
        if (parts.length <= 1) {
          out += String(rng());
        } else {
          const choices = parts.slice(1).map((_, idx) => evalArg(idx + 1));
          const pick = Math.floor(rng() * choices.length);
          out += choices[pick] ?? '';
        }
        break;
      }
      case 'setvar':
      case 'addvar':
      case 'setdefaultvar': {
        // Ignored in lorebook context per §7.2 (no mutation of variables)
        break;
      }
      default: {
        unevaluated.push(rawTag);
        out += rawTag;
        break;
      }
    }

    i = closeIdx + 2;
  }

  return out;
}

export function evaluateCbsSubset(
  rawText: string,
  ctx: CbsEvalContext,
  options?: { stripDecorators?: boolean },
): CbsEvalResult {
  const prepared = options?.stripDecorators
    ? stripLeadingDecoratorLines(rawText)
    : rawText;
  const tempVars: Record<string, string> = { ...(ctx.tempVars ?? {}) };
  const rng = ctx.rng ?? createSeededRng(0);
  const unevaluated: string[] = [];

  const text = evalCbsInternal(prepared, ctx, tempVars, rng, unevaluated);
  return { text, unevaluated };
}
