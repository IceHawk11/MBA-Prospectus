import { env } from '../config/env.js';

type Level = 'debug' | 'info' | 'warn' | 'error';

const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = RANK[env.isProduction ? 'info' : 'debug'];

function emit(level: Level, message: string, meta?: Record<string, unknown>) {
  if (RANK[level] < threshold) return;

  const line = `${new Date().toISOString()}  ${level.toUpperCase().padEnd(5)} ${message}`;
  const payload = meta && Object.keys(meta).length ? [line, meta] : [line];

  if (level === 'error') console.error(...payload);
  else if (level === 'warn') console.warn(...payload);
  else console.log(...payload);
}

export const logger = {
  debug: (message: string, meta?: Record<string, unknown>) => emit('debug', message, meta),
  info: (message: string, meta?: Record<string, unknown>) => emit('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => emit('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => emit('error', message, meta),
};
