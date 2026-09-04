import 'dotenv/config';
import { z } from 'zod';

const csv = z
  .string()
  .default('http://localhost:5173')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default('127.0.0.1'),
  CORS_ORIGIN: csv,

  // Blank is a supported state: the API runs, AI routes report why they cannot.
  AI_SERVICE_URL: z.string().default(''),
  AI_SERVICE_TOKEN: z.string().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(120_000),

  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(200).default(25),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

const raw = parsed.data;
const aiServiceUrl = raw.AI_SERVICE_URL.trim().replace(/\/+$/, '');

if (aiServiceUrl && !/^https?:\/\//i.test(aiServiceUrl)) {
  throw new Error('AI_SERVICE_URL must start with http:// or https://, or be left empty.');
}

export const env = {
  ...raw,
  AI_SERVICE_URL: aiServiceUrl,
  AI_SERVICE_TOKEN: raw.AI_SERVICE_TOKEN.trim(),
  isProduction: raw.NODE_ENV === 'production',
  maxUploadBytes: raw.MAX_UPLOAD_MB * 1024 * 1024,
  /** Whether the RAG service address has been supplied. */
  aiConfigured: aiServiceUrl.length > 0,
} as const;

export type Env = typeof env;
