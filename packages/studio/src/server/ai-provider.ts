import type { AiStoredConfig } from './ai-config.js';

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProposedFileEdit {
  path: string;
  content: string;
}

export interface AiChatCompletionResult {
  replyText: string;
  proposedEdits: ProposedFileEdit[];
  model: string;
}

/**
 * Parses structured file edit blocks emitted by the AI assistant:
 * <<<TOME_EDIT path="bot/Style.css">>>
 * ...full file content...
 * <<<END_TOME_EDIT>>>
 */
export function parseProposedEdits(replyText: string): ProposedFileEdit[] {
  const edits: ProposedFileEdit[] = [];
  const regex =
    /<<<TOME_EDIT\s+path="([^"]+)"\s*>>>\r?\n([\s\S]*?)\r?\n<<<END_TOME_EDIT>>>/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(replyText)) !== null) {
    const relPath = m[1]!.trim();
    const content = m[2]!;
    if (relPath.length > 0) {
      edits.push({ path: relPath, content });
    }
  }
  return edits;
}

export function buildAuthoringSystemPrompt(contextMarkdown: string): string {
  return [
    'You are TOME AI Authoring Assistant helping build and refine a Git-native RisuAI character card / lorebook / module repository.',
    'Follow every rule in the provided AGENTS.md, skills.md, ADRs, and World SSOT documents.',
    'Respond in Korean unless the user asks in another language.',
    '',
    'CRITICAL EDIT PROTOCOL:',
    'When proposing file modifications or new files, ALWAYS explain what you changed concisely and then output each proposed file using this exact delimiter format (with the complete updated file content inside):',
    '<<<TOME_EDIT path="relative/path/to/file.md">>>',
    '...complete file content...',
    '<<<END_TOME_EDIT>>>',
    '',
    'Rules for edits:',
    '- Never include API keys or secrets.',
    '- Keep edits minimal and preserve unrelated blocks/comments/formatting.',
    '- Follow RisuAI CBS ({{#when}}...{{/when}}), lorebook decorators (@@ at top of body), and JS RegExp (`flag` singular) rules strictly.',
    '',
    '=== WORKSPACE CONTEXT ===',
    contextMarkdown,
  ].join('\n');
}

export async function callAiProvider(
  cfg: AiStoredConfig,
  systemPrompt: string,
  messages: AiChatMessage[],
): Promise<AiChatCompletionResult> {
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');

  if (cfg.provider === 'openai-compatible') {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        temperature: cfg.temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`OpenAI-compatible API error (${resp.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await resp.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const replyText = data.choices?.[0]?.message?.content ?? '';
    return {
      replyText,
      proposedEdits: parseProposedEdits(replyText),
      model: data.model ?? cfg.model,
    };
  }

  if (cfg.provider === 'anthropic') {
    if (!cfg.apiKey.trim()) {
      throw new Error('Anthropic API key is required');
    }
    const resp = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey.trim(),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 4096,
        temperature: cfg.temperature,
        system: systemPrompt,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Anthropic API error (${resp.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await resp.json()) as {
      model?: string;
      content?: Array<{ type?: string; text?: string }>;
    };
    const replyText = (data.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text!)
      .join('\n');

    return {
      replyText,
      proposedEdits: parseProposedEdits(replyText),
      model: data.model ?? cfg.model,
    };
  }

  // Google Gemini REST API
  if (!cfg.apiKey.trim()) {
    throw new Error('Gemini API key is required');
  }
  const url = `${baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey.trim())}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      generationConfig: {
        temperature: cfg.temperature,
      },
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini API error (${resp.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const replyText = (data.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('\n');

  return {
    replyText,
    proposedEdits: parseProposedEdits(replyText),
    model: cfg.model,
  };
}

export async function testAiConnection(
  cfg: AiStoredConfig,
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string }> {
  const start = Date.now();
  const res = await callAiProvider(
    cfg,
    'Reply with exactly OK.',
    [{ role: 'user', content: 'ping' }],
  );
  return {
    ok: true,
    model: res.model,
    latencyMs: Date.now() - start,
    message: res.replyText.trim().slice(0, 80) || 'OK',
  };
}
