/**
 * Journal structuré (JSON sur la sortie standard), collecté par Docker.
 * Pas d'outil de monitoring externe (décision V9).
 *
 * Les clés sensibles sont masquées automatiquement, à toute profondeur.
 */

type Level = 'debug' | 'info' | 'warn' | 'error';
type Fields = Record<string, unknown>;

const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|credential|msisdn|otp/i;
const REDACTED = '[masqué]';

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString() : value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }
  const output: Fields = {};
  for (const [key, inner] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(inner, depth + 1);
  }
  return output;
}

function currentLevel(): Level {
  const level = process.env.LOG_LEVEL;
  return level === 'debug' || level === 'warn' || level === 'error' ? level : 'info';
}

export interface Logger {
  debug(message: string, fields?: Fields): void;
  info(message: string, fields?: Fields): void;
  warn(message: string, fields?: Fields): void;
  error(message: string, fields?: Fields): void;
  child(bindings: Fields): Logger;
}

export function createLogger(bindings: Fields = {}): Logger {
  const write = (level: Level, message: string, fields?: Fields) => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[currentLevel()]) return;
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      message,
      ...(redact({ ...bindings, ...fields }) as Fields),
    });
    if (level === 'error' || level === 'warn') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  };

  return {
    debug: (message, fields) => write('debug', message, fields),
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
    child: (more) => createLogger({ ...bindings, ...more }),
  };
}

export const logger = createLogger({ service: process.env.SERVICE_NAME ?? 'web' });
