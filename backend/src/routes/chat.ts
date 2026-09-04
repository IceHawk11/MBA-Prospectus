import { Router } from 'express';
import { z } from 'zod';

import { aiJson, callAiService } from '../lib/aiClient.js';
import { asyncHandler } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import type { QueryResponse } from '../types/index.js';

const askSchema = z.object({
  question: z.string().trim().min(1, 'Ask a question first.').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8000),
      }),
    )
    .max(20)
    .default([]),
  topK: z.number().int().min(1).max(20).optional(),
  documentIds: z.array(z.string().min(1)).max(20).optional(),
});

function toAiPayload(input: z.infer<typeof askSchema>) {
  return {
    question: input.question,
    history: input.history,
    top_k: input.topK,
    document_ids: input.documentIds,
  };
}

export const chatRouter: Router = Router();

chatRouter.post(
  '/chat',
  asyncHandler(async (req, res) => {
    const input = askSchema.parse(req.body);
    const answer = await aiJson<QueryResponse>({
      method: 'POST',
      path: '/query',
      json: toAiPayload(input),
    });
    res.json(answer);
  }),
);

chatRouter.post(
  '/chat/stream',
  asyncHandler(async (req, res) => {
    const input = askSchema.parse(req.body);

    // Cancel the upstream generation when the browser navigates away.
    const clientGone = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) clientGone.abort();
    });

    const upstream = await callAiService({
      method: 'POST',
      path: '/query/stream',
      json: toAiPayload(input),
      signal: clientGone.signal,
    });

    res.status(200);
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();

    const body = upstream.body;
    if (!body) {
      res.write('event: error\ndata: {"message":"The AI service returned an empty stream."}\n\n');
      res.end();
      return;
    }

    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
    } catch (error) {
      if (!clientGone.signal.aborted) {
        logger.warn('Answer stream interrupted', {
          reason: error instanceof Error ? error.message : String(error),
        });
        res.write('event: error\ndata: {"message":"The answer stream was interrupted."}\n\n');
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      res.end();
    }
  }),
);
