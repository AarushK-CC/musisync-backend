import { serverConfig } from "./config.js";
const priority = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40
};
function shouldLog(level) {
    return priority[level] >= priority[serverConfig.logLevel];
}
function write(level, message, meta) {
    if (!shouldLog(level))
        return;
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
    debug: (message, meta) => write("debug", message, meta),
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta)
};
