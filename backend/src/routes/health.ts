import { Router } from 'express';

import { env } from '../config/env.js';
import { aiJson } from '../lib/aiClient.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import type { AiHealth, ApiHealth, ApiHealthLive, ProviderCheck } from '../types/index.js';

const startedAt = Date.now();

export const healthRouter: Router = Router();

/**
 * Always 200. The payload — not the status code — tells the UI what is wired
 * up, so a missing AI service renders as guidance instead of a failed request.
 */
healthRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const base: ApiHealth = {
      status: 'degraded',
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      ai: {
        configured: env.aiConfigured,
        reachable: false,
        url: env.aiConfigured ? env.AI_SERVICE_URL : null,
        error: null,
        detail: null,
      },
    };

    if (!env.aiConfigured) {
      base.ai.error = AppError.aiUnconfigured().message;
      res.json(base);
      return;
    }

    try {
      const detail = await aiJson<AiHealth>({ path: '/health', timeoutMs: 5000 });
      base.ai.reachable = true;
      base.ai.detail = detail;
      base.status = detail.status === 'ok' ? 'ok' : 'degraded';
    } catch (error) {
      base.ai.error =
        error instanceof AppError ? error.message : 'The AI service health check failed.';
    }

    res.json(base);
  }),
);

/**
 * Tests the whole chain live: this response proves the backend is up (you got
 * one at all), whether it can reach the AI service, and — via the AI
 * service's own `/health/live` — whether the AI service's model provider
 * credentials actually work right now, not just whether they are present.
 * Costs one lightweight, free request to the provider (a model listing,
 * never a completion), so it's safe to call on demand.
 *
 * Always 200; read `status` and the nested fields for the real result.
 */
healthRouter.get(
  '/health/live',
  asyncHandler(async (_req, res) => {
    const result: ApiHealthLive = {
      status: 'degraded',
      backend: { status: 'ok', uptime_s: Math.round((Date.now() - startedAt) / 1000) },
      ai: {
        configured: env.aiConfigured,
        reachable: false,
        url: env.aiConfigured ? env.AI_SERVICE_URL : null,
        error: null,
      },
      provider: null,
    };

    if (!env.aiConfigured) {
      result.ai.error = AppError.aiUnconfigured().message;
      res.json(result);
      return;
    }

    try {
      // The AI service's own live check makes an outbound call to Azure (or
      // whichever provider), so it needs more headroom than the plain /health
      // proxy above, but still well under the client's overall timeout.
      const provider = await aiJson<ProviderCheck>({ path: '/health/live', timeoutMs: 15_000 });
      result.ai.reachable = true;
      result.provider = provider;
      result.status = provider.reachable && provider.authorized !== false ? 'ok' : 'degraded';
    } catch (error) {
      result.ai.error =
        error instanceof AppError ? error.message : 'The AI service connectivity check failed.';
    }

    res.json(result);
  }),
);
