import { createSeededRng, evaluateCbsSubset } from './cbs.js';
import { defaultApproximateTokenizer } from './tokenizer.js';
import type {
  BotIR,
  DecoratorIR,
  EntryIR,
  ProbeEntryResult,
  ProbeInput,
  ProbeResult,
  ToggleDef,
  Tokenizer,
} from './types.js';

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseRegexKey(raw: string): { regex: RegExp | null; error?: string } {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(raw);
  if (!m) {
    return { regex: null, error: `Regex key "${raw}" must use /pattern/flags format` };
  }
  try {
    return { regex: new RegExp(m[1]!, m[2]!) };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function matchSingleLiteralKey(
  key: string,
  haystack: string,
  opts: { caseSensitive: boolean; fullWord: boolean },
): boolean {
  if (key.length === 0) return false;
  if (opts.fullWord) {
    const flags = opts.caseSensitive ? 'u' : 'iu';
    const rx = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])${escapeRegexLiteral(key)}(?:$|[^\\p{L}\\p{N}_])`,
      flags,
    );
    return rx.test(haystack);
  }
  if (opts.caseSensitive) {
    return haystack.includes(key);
  }
  return haystack.toLowerCase().includes(key.toLowerCase());
}

function matchKeyList(
  keys: string[],
  haystack: string,
  opts: { useRegex: boolean; caseSensitive: boolean; fullWord: boolean },
): { matchedKey: string | null; invalidRegex: boolean } {
  if (keys.length === 0) return { matchedKey: null, invalidRegex: false };

  if (opts.useRegex) {
    // RisuAI disables the entire entry if ANY regex key is invalid
    const compiled: Array<{ raw: string; rx: RegExp }> = [];
    for (const k of keys) {
      const parsed = parseRegexKey(k);
      if (!parsed.regex) {
        return { matchedKey: null, invalidRegex: true };
      }
      compiled.push({ raw: k, rx: parsed.regex });
    }
    for (const item of compiled) {
      if (item.rx.test(haystack)) {
        return { matchedKey: item.raw, invalidRegex: false };
      }
    }
    return { matchedKey: null, invalidRegex: false };
  }

  for (const k of keys) {
    if (matchSingleLiteralKey(k, haystack, opts)) {
      return { matchedKey: k, invalidRegex: false };
    }
  }
  return { matchedKey: null, invalidRegex: false };
}

export function buildDefaultToggleMap(toggles: ToggleDef[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const t of toggles) {
    if (!t.key) continue;
    if (t.type === 'select' || t.type === 'check') {
      map[t.key] = '0';
    } else if (t.type === 'text' || t.type === 'textarea') {
      map[t.key] = '';
    }
  }
  return map;
}

const PLACEMENT_DECORATORS = new Set([
  'depth',
  'reverse_depth',
  'end',
  'position',
  'role',
  'priority',
  'ignore_on_max_context',
]);

const UNSIMULATED_DECORATORS = new Set([
  'inject_lore',
  'inject_at',
  'inject_prepend',
  'inject_replace',
  'keep_activate_after_match',
  'dont_activate_after_match',
  'recursive',
  'unrecursive',
  'no_recursive_search',
]);

function getDec(decorators: DecoratorIR[], name: string): DecoratorIR | undefined {
  return decorators.find((d) => !d.fallback && d.name === name);
}

export function probeBotIR(
  ir: BotIR,
  input: ProbeInput,
  tokenizer: Tokenizer = defaultApproximateTokenizer,
): ProbeResult {
  const seed = input.seed ?? 0;
  const rng = createSeededRng(seed);
  const toggles: Record<string, string> = {
    ...buildDefaultToggleMap(ir.toggles),
    ...(input.toggles ?? {}),
  };
  const variables: Record<string, string> = { ...(input.variables ?? {}) };

  const matched: ProbeEntryResult[] = [];
  const messages = input.messages ?? [];
  const defaultScanDepth = ir.lorebook.settings?.scanDepth ?? null;
  const defaultFullWord = ir.lorebook.settings?.fullWordMatching ?? false;
  const recursiveEnabled = ir.lorebook.settings?.recursiveScanning === true;

  for (let exportIndex = 0; exportIndex < ir.lorebook.entries.length; exportIndex++) {
    const entry: EntryIR = ir.lorebook.entries[exportIndex]!;
    const decs = entry.decorators;

    // RisuAI completely skips entries with empty keys and alwaysActive=false
    if (entry.keys.length === 0 && !entry.alwaysActive) {
      continue;
    }

    if (getDec(decs, 'dont_activate')) {
      continue;
    }

    const isGreetingDec = getDec(decs, 'is_greeting');
    if (isGreetingDec && isGreetingDec.args[0] !== undefined) {
      const targetGreeting = Number(isGreetingDec.args[0]);
      if (input.greetingIndex === undefined || input.greetingIndex !== targetGreeting) {
        continue;
      }
    }

    const onlyAfterDec = getDec(decs, 'activate_only_after');
    if (onlyAfterDec && onlyAfterDec.args[0] !== undefined) {
      const minCount = Number(onlyAfterDec.args[0]);
      if (messages.length < minCount) continue;
    }

    const onlyEveryDec = getDec(decs, 'activate_only_every');
    if (onlyEveryDec && onlyEveryDec.args[0] !== undefined) {
      const interval = Number(onlyEveryDec.args[0]);
      if (interval <= 0 || messages.length === 0 || messages.length % interval !== 0) {
        continue;
      }
    }

    const scanDepthDec = getDec(decs, 'scan_depth');
    const scanDepth =
      scanDepthDec && scanDepthDec.args[0] !== undefined
        ? Number(scanDepthDec.args[0])
        : defaultScanDepth;
    const scannedMsgs =
      scanDepth !== null && scanDepth > 0 ? messages.slice(-scanDepth) : messages;
    const haystack = scannedMsgs.map((m) => m.content).join('\n');

    let fullWord = defaultFullWord;
    if (getDec(decs, 'match_full_word')) fullWord = true;
    else if (getDec(decs, 'match_partial_word')) fullWord = false;

    const reasons: string[] = [];
    let activated = false;

    if (entry.alwaysActive) {
      activated = true;
      reasons.push('alwaysActive');
    } else if (getDec(decs, 'activate')) {
      activated = true;
      reasons.push('decorator:@@activate');
    } else {
      const primaryMatch = matchKeyList(entry.keys, haystack, {
        useRegex: entry.useRegex,
        caseSensitive: entry.caseSensitive,
        fullWord,
      });
      if (!primaryMatch.invalidRegex && primaryMatch.matchedKey !== null) {
        if (entry.selective && entry.secondaryKeys.length > 0) {
          const secMatch = matchKeyList(entry.secondaryKeys, haystack, {
            useRegex: entry.useRegex,
            caseSensitive: entry.caseSensitive,
            fullWord,
          });
          if (!secMatch.invalidRegex && secMatch.matchedKey !== null) {
            activated = true;
            reasons.push(`key:${primaryMatch.matchedKey}`, `secondaryKey:${secMatch.matchedKey}`);
          }
        } else {
          activated = true;
          reasons.push(`key:${primaryMatch.matchedKey}`);
        }
      }
    }

    if (!activated) continue;

    // @@additional_keys A,B (at least one must match)
    const addKeysDec = getDec(decs, 'additional_keys');
    if (addKeysDec && addKeysDec.args.length > 0) {
      const extraMatch = matchKeyList(addKeysDec.args, haystack, {
        useRegex: false,
        caseSensitive: entry.caseSensitive,
        fullWord,
      });
      if (extraMatch.matchedKey === null) continue;
      reasons.push(`additionalKey:${extraMatch.matchedKey}`);
    }

    // @@exclude_keys A,B (any match disables)
    const exclDec = getDec(decs, 'exclude_keys');
    if (exclDec && exclDec.args.length > 0) {
      const exclMatch = matchKeyList(exclDec.args, haystack, {
        useRegex: false,
        caseSensitive: entry.caseSensitive,
        fullWord,
      });
      if (exclMatch.matchedKey !== null) continue;
    }

    // @@exclude_keys_all A,B (all must match to disable)
    const exclAllDec = getDec(decs, 'exclude_keys_all');
    if (exclAllDec && exclAllDec.args.length > 0) {
      const allMatched = exclAllDec.args.every((k) =>
        matchSingleLiteralKey(k, haystack, {
          caseSensitive: entry.caseSensitive,
          fullWord,
        }),
      );
      if (allMatched) continue;
    }

    // @@probability N
    const probDec = getDec(decs, 'probability');
    if (probDec && probDec.args[0] !== undefined) {
      const prob = Number(probDec.args[0]);
      if (rng() * 100 >= prob) continue;
      reasons.push(`probability:${prob}%`);
    }

    // Collect placement metadata & unsimulated markers
    const placement: Record<string, string | number | boolean> = {};
    const unsimulated: string[] = [];
    for (const d of decs) {
      if (PLACEMENT_DECORATORS.has(d.name)) {
        if (d.args.length === 0) placement[d.name] = true;
        else if (d.args.length === 1 && /^-?\d+$/.test(d.args[0]!)) {
          placement[d.name] = Number(d.args[0]);
        } else {
          placement[d.name] = d.args.join(',');
        }
      }
      if (UNSIMULATED_DECORATORS.has(d.name)) {
        unsimulated.push(`@@${d.name}`);
      }
    }
    if (recursiveEnabled) {
      unsimulated.push('recursiveScanning');
    }

    // Evaluate CBS on emitted content (with leading decorators stripped)
    const evalRes = evaluateCbsSubset(
      entry.emitted,
      {
        toggles,
        variables,
        userName: input.userName,
        charName: input.charName ?? ir.card.name,
        rng,
      },
      { stripDecorators: true },
    );

    const emptyEvaluatedBody = evalRes.text.trim().length === 0;
    const estimatedTokens = tokenizer.countTokens(evalRes.text);

    matched.push({
      id: entry.id,
      uid: entry.uid,
      title: entry.title,
      order: entry.order,
      exportIndex,
      reasons,
      evaluatedText: evalRes.text,
      emptyEvaluatedBody,
      estimatedTokens,
      approximateTokens: tokenizer.approximate,
      unevaluated: evalRes.unevaluated,
      placement,
      unsimulated,
    });
  }

  // Sort by increasing order, breaking ties by export order (M1-CONTRACT)
  matched.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.exportIndex - b.exportIndex;
  });

  const totalTokens = matched.reduce((acc, m) => acc + m.estimatedTokens, 0);

  return {
    matched,
    totalTokens,
    approximateTokens: tokenizer.approximate,
    tokenizerName: tokenizer.name,
    seed,
  };
}
