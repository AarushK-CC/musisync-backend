export type ServerConfig = {
  port: number;
  host: string;
  wsPath: string;
  corsOrigin: string;
  maxActiveRooms: number;
  localFallbackHint: string;
  roomTimeoutMinutes: number;
  roomStateFile: string;
  logLevel: "debug" | "info" | "warn" | "error";
  nodeEnv: "development" | "production";
};

export const serverConfig: ServerConfig = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || "0.0.0.0",
  wsPath: process.env.WS_PATH || "/sync",
  corsOrigin: process.env.CORS_ORIGIN || "*",
  maxActiveRooms: Number(process.env.MAX_ACTIVE_ROOMS || 500),
  localFallbackHint: process.env.LOCAL_FALLBACK_HINT || "Try local hosting mode with LAN IP",
  roomTimeoutMinutes: Number(process.env.ROOM_TIMEOUT_MINUTES || 30),
  roomStateFile: process.env.ROOM_STATE_FILE || ".data/rooms-state.json",
  logLevel: (process.env.LOG_LEVEL as ServerConfig["logLevel"]) || "info",
  nodeEnv: process.env.NODE_ENV === "production" ? "production" : "development"
};
