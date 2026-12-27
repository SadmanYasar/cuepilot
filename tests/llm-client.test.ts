import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateMultimodalText } from '../src/core/llm-client';
import type { StudioSettings } from '../src/types/schema';

const baseSettings: StudioSettings = {
  geminiApiKey: 'gem-key',
  computerUseModel: 'gemini-2.5-flash',
  decisionsModel: 'gemini-decision-2',
  cdpPort: 9222,
  confidenceThreshold: 0.9,
  simulationMode: false,
  autoResetAfterPrep: true,
  showGazeHud: false,
  aiProvider: 'gemini',
  openaiApiKey: 'oa-key',
  anthropicApiKey: 'ant-key',
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'llama3.2',
};

describe('llm-client multi-provider support', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls OpenAI chat completions when aiProvider is openai', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Welcome [click Analytics, zoom 1.6x]' } }] }),
    } as Response);

    const res = await generateMultimodalText('Write script', 'AAA=', {
      ...baseSettings,
      aiProvider: 'openai',
    });
    expect(res.provider).toBe('openai');
    expect(res.text).toContain('[click Analytics, zoom 1.6x]');
    expect(String(spy.mock.calls[0][0])).toContain('api.openai.com/v1/chat/completions');
  });

  it('calls Anthropic messages API when aiProvider is anthropic', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ text: 'Hello [click Billing, zoom 1.5x]' }] }),
    } as Response);

    const res = await generateMultimodalText('Write script', 'AAA=', {
      ...baseSettings,
      aiProvider: 'anthropic',
    });
    expect(res.provider).toBe('anthropic');
    expect(res.text).toContain('[click Billing, zoom 1.5x]');
    expect(String(spy.mock.calls[0][0])).toContain('api.anthropic.com/v1/messages');
  });

  it('calls local Ollama /api/chat when aiProvider is ollama (zero API key)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ message: { content: 'Local demo [click Overview, zoom 1.5x]' } }),
    } as Response);

    const res = await generateMultimodalText('Write script', null, {
      ...baseSettings,
      geminiApiKey: '',
      aiProvider: 'ollama',
    });
    expect(res.provider).toBe('ollama');
    expect(res.text).toContain('[click Overview, zoom 1.5x]');
    expect(String(spy.mock.calls[0][0])).toBe('http://127.0.0.1:11434/api/chat');
  });
});
