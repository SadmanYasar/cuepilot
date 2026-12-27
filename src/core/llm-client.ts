import type { AIProvider, StudioSettings } from '../types/schema';

export interface ScriptGenResult {
  text?: string;
  provider: AIProvider;
  error?: string;
}

/**
 * Calls the user's selected AI provider (Gemini, OpenAI, Anthropic, or local Ollama)
 * with a multimodal prompt (page screenshot JPEG + text instructions).
 */
export async function generateMultimodalText(
  prompt: string,
  screenshotJpegBase64: string | null,
  settings: StudioSettings,
): Promise<ScriptGenResult> {
  const provider: AIProvider = settings.aiProvider || 'gemini';

  try {
    if (provider === 'openai') {
      const apiKey = settings.openaiApiKey?.trim();
      if (!apiKey) return { provider, error: 'Missing OPENAI_API_KEY in Studio Settings.' };
      const model = settings.openaiModel?.trim() || 'gpt-4o-mini';
      const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
      if (screenshotJpegBase64) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${screenshotJpegBase64}` },
        });
      }
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 360,
          messages: [{ role: 'user', content }],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { provider, error: `OpenAI HTTP ${res.status}: ${errText.slice(0, 140)}` };
      }
      const json: any = await res.json();
      const text = String(json?.choices?.[0]?.message?.content || '').trim();
      return text ? { provider, text } : { provider, error: 'OpenAI returned empty text.' };
    }

    if (provider === 'anthropic') {
      const apiKey = settings.anthropicApiKey?.trim();
      if (!apiKey) return { provider, error: 'Missing ANTHROPIC_API_KEY in Studio Settings.' };
      const model = settings.anthropicModel?.trim() || 'claude-3-5-haiku-latest';
      const content: Array<Record<string, unknown>> = [];
      if (screenshotJpegBase64) {
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: 'image/jpeg',
            data: screenshotJpegBase64,
          },
        });
      }
      content.push({ type: 'text', text: prompt });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 360,
          temperature: 0.4,
          messages: [{ role: 'user', content }],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { provider, error: `Anthropic HTTP ${res.status}: ${errText.slice(0, 140)}` };
      }
      const json: any = await res.json();
      const text = String(json?.content?.[0]?.text || '').trim();
      return text ? { provider, text } : { provider, error: 'Anthropic returned empty text.' };
    }

    if (provider === 'ollama') {
      const baseUrl = (settings.ollamaUrl?.trim() || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const model = settings.ollamaModel?.trim() || 'llama3.2';
      const msg: Record<string, unknown> = { role: 'user', content: prompt };
      if (screenshotJpegBase64 && /vision|llava|gemma3|qwen2\.5vl|minicpm/i.test(model)) {
        msg.images = [screenshotJpegBase64];
      }
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [msg],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { provider, error: `Ollama HTTP ${res.status}: ${errText.slice(0, 140)}` };
      }
      const json: any = await res.json();
      const text = String(json?.message?.content || '').trim();
      return text ? { provider, text } : { provider, error: 'Ollama returned empty text.' };
    }

    // Default: Gemini
    const apiKey = settings.geminiApiKey?.trim();
    if (!apiKey) return { provider: 'gemini', error: 'Missing GEMINI_API_KEY in Studio Settings.' };
    const parts: Array<Record<string, unknown>> = [];
    if (screenshotJpegBase64) {
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: screenshotJpegBase64 } });
    }
    parts.push({ text: prompt });
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 360,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      },
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { provider: 'gemini', error: `Gemini HTTP ${res.status}: ${errText.slice(0, 140)}` };
    }
    const json: any = await res.json();
    const text = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    return text ? { provider: 'gemini', text } : { provider: 'gemini', error: 'Gemini returned empty text.' };
  } catch (err: any) {
    return { provider, error: err?.message || String(err) };
  }
}
