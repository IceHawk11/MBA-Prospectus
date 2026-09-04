import { env } from '../config/env.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  path: string;
  json?: unknown;
  body?: FormData | Uint8Array | string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function serviceHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (env.AI_SERVICE_TOKEN) headers['x-service-token'] = env.AI_SERVICE_TOKEN;
  return headers;
}

async function describeFailure(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  if (!text) return `The AI service returned HTTP ${response.status}.`;
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; message?: unknown };
    const detail = parsed.detail ?? parsed.message;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] as { msg?: string };
      if (first?.msg) return first.msg;
    }
  } catch {
    // Not JSON — fall through to the raw body.
  }
  return text.slice(0, 300);
}

/** Performs a request against the RAG service, mapping failures to AppError. */
export async function callAiService(options: RequestOptions): Promise<Response> {
  if (!env.aiConfigured) throw AppError.aiUnconfigured();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? env.AI_TIMEOUT_MS);

  const abortUpstream = () => controller.abort();
  options.signal?.addEventListener('abort', abortUpstream, { once: true });

  try {
    const response = await fetch(`${env.AI_SERVICE_URL}${options.path}`, {
      method: options.method ?? 'GET',
      headers: serviceHeaders(
        options.json ? { 'content-type': 'application/json', ...options.headers } : options.headers,
      ),
      body: options.json ? JSON.stringify(options.json) : options.body,
      signal: controller.signal,
    });

    if (!response.ok) {
      const message = await describeFailure(response);
      const code = response.status === 422 ? 'UNPROCESSABLE' : 'AI_SERVICE_ERROR';
      throw new AppError(response.status === 422 ? 422 : 502, code, message);
    }

    return response;
  } catch (error) {
    if (error instanceof AppError) throw error;

    if (error instanceof Error && error.name === 'AbortError') {
      if (options.signal?.aborted) throw error;
      throw new AppError(
        504,
        'AI_SERVICE_UNREACHABLE',
        'The AI service did not respond in time.',
        { url: env.AI_SERVICE_URL },
      );
    }

    logger.error('AI service request failed', {
      path: options.path,
      reason: error instanceof Error ? error.message : String(error),
    });

    throw new AppError(
      503,
      'AI_SERVICE_UNREACHABLE',
      `Could not reach the AI service at ${env.AI_SERVICE_URL}. Check that it is running.`,
      { url: env.AI_SERVICE_URL },
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abortUpstream);
  }
}

export async function aiJson<T>(options: RequestOptions): Promise<T> {
  const response = await callAiService(options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
