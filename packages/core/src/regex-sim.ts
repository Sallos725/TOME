import { createSeededRng, evaluateCbsSubset } from './cbs.js';
import { sanitizeRisuRegexFlags } from './linter.js';
import { buildDefaultToggleMap } from './probe.js';
import { defaultApproximateTokenizer } from './tokenizer.js';
import type { BotIR, RegexScriptIR, Tokenizer } from './types.js';

export type RegexSimMode =
  | 'editdisplay'
  | 'editoutput'
  | 'editinput'
  | 'editprocess'
  | 'edittrans';

export interface RegexSimOptions {
  mode: RegexSimMode;
  toggles?: Record<string, string>;
  variables?: Record<string, string>;
  userName?: string;
  charName?: string;
  seed?: number;
}

export interface RegexScriptTrace {
  index: number;
  comment: string;
  order: number;
  flags: string;
  matched: boolean;
  error?: string;
  unsimulated: string[];
}

export interface RegexSimResult {
  output: string;
  traces: RegexScriptTrace[];
  unevaluated: string[];
  unsimulated: string[];
}

interface ParsedSpecialFlags {
  order: number;
  hasExplicitOrder: boolean;
  cbsIn: boolean;
  noEndNl: boolean;
  moveTop: boolean;
  moveBottom: boolean;
  repeatBack: boolean;
  inject: boolean;
}

function parseSpecialFlags(sc: RegexScriptIR): ParsedSpecialFlags {
  const out: ParsedSpecialFlags = {
    order: 0,
    hasExplicitOrder: false,
    cbsIn: false,
    noEndNl: false,
    moveTop: false,
    moveBottom: false,
    repeatBack: false,
    inject: false,
  };
  if (!sc.ableFlag || !sc.flag || !sc.flag.includes('<')) {
    return out;
  }

  const tagRegex = /<([^>]+)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(sc.flag)) !== null) {
    const parts = m[1]!.split(',').map((s) => s.trim());
    for (const part of parts) {
      const orderMatch = /^order\s+(-?\d+)$/i.exec(part);
      if (orderMatch) {
        out.order = Number(orderMatch[1]);
        out.hasExplicitOrder = true;
        continue;
      }
      const lower = part.toLowerCase();
      if (lower === 'cbs') out.cbsIn = true;
      else if (lower === 'no_end_nl') out.noEndNl = true;
      else if (lower === 'move_top') out.moveTop = true;
      else if (lower === 'move_bottom') out.moveBottom = true;
      else if (lower === 'repeat_back') out.repeatBack = true;
      else if (lower === 'inject') out.inject = true;
    }
  }
  return out;
}

export function simulateRegexScripts(
  scripts: RegexScriptIR[],
  inputText: string,
  options: RegexSimOptions,
): RegexSimResult {
  const rng = createSeededRng(options.seed ?? 0);
  const toggles = options.toggles ?? {};
  const variables = options.variables ?? {};

  const candidates = scripts
    .map((sc, originalIndex) => ({
      sc,
      originalIndex,
      special: parseSpecialFlags(sc),
    }))
    .filter((item) => item.sc.type === options.mode && item.sc.in.length > 0);

  const anyExplicitOrder = candidates.some((c) => c.special.hasExplicitOrder);
  if (anyExplicitOrder) {
    candidates.sort((a, b) => {
      if (b.special.order !== a.special.order) {
        return b.special.order - a.special.order;
      }
      return a.originalIndex - b.originalIndex;
    });
  }

  let current = inputText;
  const traces: RegexScriptTrace[] = [];
  const allUnevaluated: string[] = [];
  const allUnsimulated: string[] = [];

  for (const item of candidates) {
    const { sc, originalIndex, special } = item;
    const flags = sanitizeRisuRegexFlags(sc.flag, sc.ableFlag);
    const traceUnsim: string[] = [];

    let pattern = sc.in;
    if (special.cbsIn) {
      const cbsInRes = evaluateCbsSubset(pattern, {
        toggles,
        variables,
        userName: options.userName,
        charName: options.charName,
        rng,
      });
      pattern = cbsInRes.text;
      allUnevaluated.push(...cbsInRes.unevaluated);
    }

    let regex: RegExp;
    try {
      regex = new RegExp(pattern, flags);
    } catch (err) {
      traces.push({
        index: originalIndex,
        comment: sc.comment,
        order: special.order,
        flags,
        matched: false,
        error: err instanceof Error ? err.message : String(err),
        unsimulated: [],
      });
      continue;
    }

    const matched = regex.test(current);
    regex.lastIndex = 0;

    if (!matched) {
      if (
        options.mode !== 'edittrans' &&
        (special.repeatBack || sc.out.startsWith('@@repeat_back'))
      ) {
        traceUnsim.push('@@repeat_back');
        allUnsimulated.push('@@repeat_back');
      }
      traces.push({
        index: originalIndex,
        comment: sc.comment,
        order: special.order,
        flags,
        matched: false,
        unsimulated: traceUnsim,
      });
      continue;
    }

    let outStr = sc.out.replace(/\$n/g, '\n');
    if (
      options.mode !== 'edittrans' &&
      !special.noEndNl &&
      outStr.endsWith('>')
    ) {
      outStr += '\n';
    }

    // Check OUT prefix commands (skipped in edittrans)
    if (options.mode !== 'edittrans') {
      if (outStr.startsWith('@@emo ')) {
        traceUnsim.push('@@emo');
        allUnsimulated.push('@@emo');
        traces.push({
          index: originalIndex,
          comment: sc.comment,
          order: special.order,
          flags,
          matched: true,
          unsimulated: traceUnsim,
        });
        continue;
      }
      if (outStr.startsWith('@@inject') || special.inject) {
        traceUnsim.push('@@inject');
        allUnsimulated.push('@@inject');
        traces.push({
          index: originalIndex,
          comment: sc.comment,
          order: special.order,
          flags,
          matched: true,
          unsimulated: traceUnsim,
        });
        continue;
      }
      if (outStr.startsWith('@@repeat_back')) {
        traceUnsim.push('@@repeat_back');
        allUnsimulated.push('@@repeat_back');
      }
      if (outStr.startsWith('@@move_top ') || special.moveTop) {
        const tpl = outStr.startsWith('@@move_top ')
          ? outStr.slice('@@move_top '.length)
          : outStr;
        const singleFlags = flags.replace(/g/g, '');
        const singleRx = new RegExp(pattern, singleFlags);
        const m = singleRx.exec(current);
        if (m) {
          const rendered = m[0].replace(singleRx, tpl);
          const stripped =
            current.slice(0, m.index) + current.slice(m.index + m[0].length);
          const evalRes = evaluateCbsSubset(`${rendered}\n${stripped}`, {
            toggles,
            variables,
            userName: options.userName,
            charName: options.charName,
            rng,
          });
          current = evalRes.text;
          allUnevaluated.push(...evalRes.unevaluated);
        }
        traces.push({
          index: originalIndex,
          comment: sc.comment,
          order: special.order,
          flags,
          matched: true,
          unsimulated: traceUnsim,
        });
        continue;
      }
      if (outStr.startsWith('@@move_bottom ') || special.moveBottom) {
        const tpl = outStr.startsWith('@@move_bottom ')
          ? outStr.slice('@@move_bottom '.length)
          : outStr;
        const singleFlags = flags.replace(/g/g, '');
        const singleRx = new RegExp(pattern, singleFlags);
        const m = singleRx.exec(current);
        if (m) {
          const rendered = m[0].replace(singleRx, tpl);
          const stripped =
            current.slice(0, m.index) + current.slice(m.index + m[0].length);
          const evalRes = evaluateCbsSubset(`${stripped}\n${rendered}`, {
            toggles,
            variables,
            userName: options.userName,
            charName: options.charName,
            rng,
          });
          current = evalRes.text;
          allUnevaluated.push(...evalRes.unevaluated);
        }
        traces.push({
          index: originalIndex,
          comment: sc.comment,
          order: special.order,
          flags,
          matched: true,
          unsimulated: traceUnsim,
        });
        continue;
      }
    }

    const replaced = current.replace(regex, outStr);
    const evalRes = evaluateCbsSubset(replaced, {
      toggles,
      variables,
      userName: options.userName,
      charName: options.charName,
      rng,
    });
    current = evalRes.text;
    allUnevaluated.push(...evalRes.unevaluated);

    traces.push({
      index: originalIndex,
      comment: sc.comment,
      order: special.order,
      flags,
      matched: true,
      unsimulated: traceUnsim,
    });
  }

  return {
    output: current,
    traces,
    unevaluated: allUnevaluated,
    unsimulated: allUnsimulated,
  };
}

// --- §7.5 RisuAI CSS Scoping & HTML Sanitizer ---

export interface RisuHtmlPreviewResult {
  sanitizedHtml: string;
  scopedCss: string;
  srcDoc: string;
  warnings: string[];
  droppedStyleBlocks: number;
}

function stripCssComments(css: string): { ok: true; text: string } | { ok: false; error: string } {
  let out = '';
  let i = 0;
  let inStr: '"' | "'" | null = null;
  while (i < css.length) {
    const ch = css[i]!;
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < css.length) {
        out += css[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        return { ok: false, error: 'Unclosed CSS comment /*' };
      }
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  if (inStr) {
    return { ok: false, error: `Unclosed CSS string (${inStr})` };
  }
  return { ok: true, text: out };
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let inStr: '"' | "'" | null = null;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inStr) {
      if (ch === '\\') {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === '(') {
      depthParen++;
    } else if (ch === ')') {
      if (depthParen > 0) depthParen--;
    } else if (ch === '[') {
      depthBracket++;
    } else if (ch === ']') {
      if (depthBracket > 0) depthBracket--;
    } else if (depthParen === 0 && depthBracket === 0 && ch === delimiter) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function prefixCssClasses(selector: string): string {
  // Replace `.class-name` with `.x-risu-class-name` unless already `.x-risu-...`
  return selector.replace(/\.([A-Za-z_-][A-Za-z0-9_-]*)/g, (full, cls: string) => {
    if (cls.startsWith('x-risu-')) return full;
    return `.x-risu-${cls}`;
  });
}

function isDisallowedRootSelector(sel: string): boolean {
  return /(^|[\s>+~,(])(:root|html|body)(?=$|[\s>+~,.#[:)])/i.test(sel.trim());
}

function scopeCssBlockContent(
  css: string,
  warnings: string[],
): { ok: true; css: string } | { ok: false; error: string } {
  const uncommented = stripCssComments(css);
  if (!uncommented.ok) return uncommented;
  const src = uncommented.text;

  let i = 0;
  const out: string[] = [];

  const skipWs = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };

  const readBalancedBlock = (): { ok: true; body: string } | { ok: false; error: string } => {
    // Assumes src[i] === '{'
    let depth = 0;
    let inStr: '"' | "'" | null = null;
    const start = i + 1;
    for (; i < src.length; i++) {
      const ch = src[i]!;
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = ch;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const body = src.slice(start, i);
          i++; // consume closing '}'
          return { ok: true, body };
        }
      }
    }
    return { ok: false, error: 'Unclosed CSS block "{"' };
  };

  while (i < src.length) {
    skipWs();
    if (i >= src.length) break;

    if (src[i] === '}') {
      return { ok: false, error: 'Unexpected closing "}" in CSS' };
    }

    // Read prelude until '{' or ';'
    const preludeStart = i;
    let inStr: '"' | "'" | null = null;
    let found: '{' | ';' | null = null;
    while (i < src.length) {
      const ch = src[i]!;
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === inStr) inStr = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = ch;
        i++;
        continue;
      }
      if (ch === '}') {
        return { ok: false, error: 'Unexpected closing "}" in CSS selector/prelude' };
      }
      if (ch === '{' || ch === ';') {
        found = ch;
        break;
      }
      i++;
    }

    const prelude = src.slice(preludeStart, i).trim();

    if (found === null) {
      if (prelude.length > 0) {
        return { ok: false, error: `Incomplete CSS rule "${prelude.slice(0, 40)}"` };
      }
      break;
    }

    if (found === ';') {
      i++; // consume ';'
      if (prelude.startsWith('@')) {
        if (/^@import\b/i.test(prelude) && /data:/i.test(prelude)) {
          warnings.push('Blocked @import with data: URL');
        } else {
          out.push(`${prelude};`);
        }
      } else if (prelude.length > 0) {
        return { ok: false, error: `Stray declaration outside rule block: "${prelude.slice(0, 40)}"` };
      }
      continue;
    }

    // found === '{'
    const block = readBalancedBlock();
    if (!block.ok) return block;

    if (prelude.length === 0) {
      return { ok: false, error: 'Empty CSS selector before "{"' };
    }

    if (prelude.startsWith('@')) {
      const atName = /^@([A-Za-z-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? '';
      if (atName === 'media' || atName === 'supports' || atName === 'container') {
        const inner = scopeCssBlockContent(block.body, warnings);
        if (!inner.ok) return inner;
        out.push(`${prelude} {\n${inner.css}\n}`);
      } else {
        // @keyframes, @font-face, etc. preserved as-is
        out.push(`${prelude} {${block.body}}`);
      }
      continue;
    }

    // Validate declaration syntax inside block (each non-empty decl must contain ':')
    const decls = splitTopLevel(block.body, ';');
    for (const d of decls) {
      const trimmed = d.trim();
      if (trimmed.length === 0) continue;
      if (!trimmed.includes(':') || trimmed.includes('{') || trimmed.includes('}')) {
        return { ok: false, error: `Invalid CSS declaration "${trimmed.slice(0, 40)}"` };
      }
    }

    const selectors = splitTopLevel(prelude, ',').map((s) => s.trim()).filter(Boolean);
    const validSelectors: string[] = [];
    for (const sel of selectors) {
      if (isDisallowedRootSelector(sel)) {
        warnings.push(`Ignored disallowed root selector "${sel}" (:root/html/body are disabled in RisuAI)`);
        continue;
      }
      validSelectors.push(`.chattext ${prefixCssClasses(sel)}`);
    }

    if (validSelectors.length > 0) {
      out.push(`${validSelectors.join(', ')} { ${block.body.trim()} }`);
    }
  }

  return { ok: true, css: out.join('\n') };
}

function prefixHtmlClassAttributes(html: string): string {
  return html.replace(
    /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, dbl: string | undefined, sgl: string | undefined) => {
      const raw = dbl ?? sgl ?? '';
      const prefixed = raw
        .split(/\s+/)
        .filter((t) => t.length > 0)
        .map((cls) => (cls.startsWith('x-risu-') ? cls : `x-risu-${cls}`))
        .join(' ');
      return `class="${prefixed}"`;
    },
  );
}

function sanitizeHtmlBody(html: string): string {
  let clean = html;
  // Strip <script> blocks and stray <script> tags
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<script\b[^>]*\/?>/gi, '');
  // Strip inline on* event attributes
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript: URLs in href/src
  clean = clean.replace(
    /\b(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi,
    '$1="#"',
  );
  // Prefix class tokens with x-risu-
  clean = prefixHtmlClassAttributes(clean);
  return clean;
}

export function prepareRisuHtmlPreview(
  renderedHtml: string,
  backgroundHTML = '',
): RisuHtmlPreviewResult {
  const warnings: string[] = [];
  let droppedStyleBlocks = 0;
  const rawStyleBlocks: string[] = [];

  const extractStyles = (input: string): string =>
    input.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
      rawStyleBlocks.push(css);
      return '';
    });

  extractStyles(backgroundHTML);
  const bodyWithoutStyles = extractStyles(renderedHtml);

  const scopedBlocks: string[] = [];
  for (let i = 0; i < rawStyleBlocks.length; i++) {
    const res = scopeCssBlockContent(rawStyleBlocks[i]!, warnings);
    if (!res.ok) {
      droppedStyleBlocks++;
      warnings.push(
        `Dropped <style> block #${i + 1} due to CSS syntax error (matching RisuAI behavior): ${res.error}`,
      );
    } else if (res.css.trim().length > 0) {
      scopedBlocks.push(res.css);
    }
  }

  const scopedCss = scopedBlocks.join('\n\n');
  const sanitizedHtml = sanitizeHtmlBody(bodyWithoutStyles);

  const srcDoc = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 12px;
    background: #14171f;
    color: #e6ebf5;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
    font-size: 14px;
    line-height: 1.6;
  }
  .chattext {
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
${scopedCss ? `<style>\n${scopedCss}\n</style>` : ''}
</head>
<body>
<div class="chattext">${sanitizedHtml}</div>
</body>
</html>`;

  return {
    sanitizedHtml,
    scopedCss,
    srcDoc,
    warnings,
    droppedStyleBlocks,
  };
}

// --- Token Budget Breakdown for Studio Health & Build ---

export interface BudgetScenarioReport {
  name: string;
  totalTokens: number;
  limit: number | null;
  exceeded: boolean;
  approximate: boolean;
  tokenizerName: string;
  entries: Array<{
    id: string;
    title: string;
    tokens: number;
    emptyEvaluatedBody: boolean;
  }>;
}

export function computeBudgetReport(
  ir: BotIR,
  tokenizer: Tokenizer = defaultApproximateTokenizer,
): BudgetScenarioReport[] {
  const defaultLimit =
    ir.manifest.budget?.maxTokens ?? ir.lorebook.settings?.tokenBudget ?? null;

  const scenarios =
    ir.manifest.budget?.scenarios && ir.manifest.budget.scenarios.length > 0
      ? ir.manifest.budget.scenarios
      : [
          {
            name: 'default',
            toggles: buildDefaultToggleMap(ir.toggles),
            variables: {},
            maxTokens: defaultLimit ?? undefined,
          },
          {
            name: 'all-on',
            toggles: Object.fromEntries(
              ir.toggles
                .filter((t) => t.key && (t.type === 'check' || t.type === 'select'))
                .map((t) => [t.key, t.type === 'check' ? '1' : '0']),
            ),
            variables: {},
            maxTokens: defaultLimit ?? undefined,
          },
        ];

  return scenarios.map((scen) => {
    const limit = scen.maxTokens ?? defaultLimit;
    const toggles = {
      ...buildDefaultToggleMap(ir.toggles),
      ...(scen.toggles ?? {}),
    };
    const variables = { ...(scen.variables ?? {}) };

    const entryBreakdown: BudgetScenarioReport['entries'] = [];
    let totalTokens = 0;

    for (const entry of ir.lorebook.entries) {
      if (!entry.alwaysActive) continue;
      const evalRes = evaluateCbsSubset(
        entry.emitted,
        { toggles, variables, charName: ir.card.name },
        { stripDecorators: true },
      );
      const tokens = tokenizer.countTokens(evalRes.text);
      totalTokens += tokens;
      entryBreakdown.push({
        id: entry.id,
        title: entry.title,
        tokens,
        emptyEvaluatedBody: evalRes.text.trim().length === 0,
      });
    }

    return {
      name: scen.name,
      totalTokens,
      limit,
      exceeded: limit !== null && totalTokens > limit,
      approximate: tokenizer.approximate,
      tokenizerName: tokenizer.name,
      entries: entryBreakdown,
    };
  });
}
