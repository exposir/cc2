/**
- [INPUT]: 依赖 DeepSeek API Key、自然语言请求与活跃文件上下文
- [OUTPUT]: 对外提供 DeepSeek changes[] 生成能力与结果归一化
- [POS]: core 模块的外部 LLM 适配器，负责接入 DeepSeek 厂商能力
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function extractJsonArray(text) {
  const raw = normalizeString(text);
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    const candidate = fenced[1].trim();
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // ignore
    }
  }

  const firstBracket = raw.indexOf('[');
  const lastBracket = raw.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const candidate = raw.slice(firstBracket, lastBracket + 1);
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // ignore
    }
  }

  return [];
}

function normalizeChanges(rawChanges, fallbackTargetPath) {
  const normalized = [];

  for (let i = 0; i < rawChanges.length; i += 1) {
    const item = rawChanges[i] || {};
    const tool = normalizeString(item.tool) || 'replace_ast_node';
    const targetPath = normalizeString(item.target_path) || fallbackTargetPath;
    if (!targetPath) continue;

    if (tool === 'replace_ast_node') {
      const nodeId = normalizeString(item.node_id) || 'line:1';
      const newCode = normalizeString(item.new_code) || normalizeString(item.replace);
      if (!newCode) continue;
      normalized.push({
        tool,
        target_path: targetPath,
        node_id: nodeId,
        new_code: newCode,
      });
      continue;
    }

    const find = typeof item.find === 'string' ? item.find : '';
    const replace = normalizeString(item.replace) || normalizeString(item.new_code);
    if (!replace) continue;
    normalized.push({
      tool: 'text_patch',
      target_path: targetPath,
      find,
      replace,
    });
  }

  return normalized;
}

function buildSystemPrompt() {
  return [
    '你是代码变更规划器。',
    '你的唯一输出必须是 JSON 数组，不要输出任何解释性文字。',
    '每个数组元素必须是对象，字段如下：',
    '- tool: "replace_ast_node" 或 "text_patch"',
    '- target_path: 相对路径',
    '- node_id: 当 tool=replace_ast_node 时必须有（例如 line:12 或 __FULL_FILE__）',
    '- new_code: 当 tool=replace_ast_node 时必须有',
    '- find/replace: 当 tool=text_patch 时使用',
    '如果用户没有给出精确改动位置，优先生成 replace_ast_node 并使用 line:1 + 完整替换内容。',
  ].join('\n');
}

function buildUserPrompt(request) {
  const memoryHints = Array.isArray(request?.memory_hits)
    ? request.memory_hits.map((item) => ({
      id: item?.id || '',
      source: item?.source || '',
      score: item?.score ?? null,
      text: item?.text || '',
    }))
    : [];

  const payload = {
    task: normalizeString(request?.prompt || request?.nl_prompt),
    active_files: Array.isArray(request?.active_files) ? request.active_files : [],
    target_path_hint: normalizeString(request?.target_path),
    retry_feedback: normalizeString(request?.retry_feedback || ''),
    memory_hints: memoryHints,
    constraints: {
      prefer_tool: 'replace_ast_node',
      return_json_array_only: true,
    },
  };

  return JSON.stringify(payload, null, 2);
}

function defaultFetchImpl() {
  if (typeof fetch !== 'function') {
    throw new Error('Global fetch is not available in current Node runtime.');
  }
  return fetch;
}

export async function generateChangesWithDeepSeek(input) {
  const apiKey = normalizeString(input?.apiKey);
  if (!apiKey) {
    throw new Error('Missing DeepSeek API key.');
  }

  const model = normalizeString(input?.model) || 'deepseek-chat';
  const baseUrl = (normalizeString(input?.baseUrl) || 'https://api.deepseek.com').replace(/\/$/, '');
  const endpoint = `${baseUrl}/chat/completions`;

  const request = input?.request ?? {};
  const fallbackTargetPath = normalizeString(request?.target_path)
    || (Array.isArray(request?.active_files) ? normalizeString(request.active_files[0]) : '');

  const fetchImpl = input?.fetchImpl || defaultFetchImpl();
  const payload = {
    model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: buildUserPrompt(request) },
    ],
    temperature: 0,
    stream: false,
  };

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(`DeepSeek API error (${response.status}): ${rawText}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`DeepSeek response is not valid JSON: ${error.message}`);
  }

  const content = parsed?.choices?.[0]?.message?.content ?? '';
  const rawChanges = extractJsonArray(content);
  const changes = normalizeChanges(rawChanges, fallbackTargetPath);

  if (changes.length === 0) {
    throw new Error('DeepSeek returned no valid changes array.');
  }

  return {
    provider: 'deepseek',
    model: parsed?.model || model,
    usage: parsed?.usage || null,
    raw_content: content,
    changes,
  };
}
