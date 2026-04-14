import { serverConfig } from "./config.js";

type Level = "debug" | "info" | "warn" | "error";
const priority: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

function shouldLog(level: Level): boolean {
  return priority[level] >= priority[serverConfig.logLevel];
}

function write(level: Level, message: string, meta?: Record<string, unknown>): void {
  if (!shouldLog(level)) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    mode: serverConfig.nodeEnv,
    level,
    message,
    ...meta
  });
  // eslint-disable-next-line no-console
  console.log(line);
}

export const serverLogger = {
  debug: (message: string, meta?: Record<string, unknown>) => write("debug", message, meta),
  info: (message: string, meta?: Record<string, unknown>) => write("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write("error", message, meta)
};
