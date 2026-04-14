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
export declare const serverConfig: ServerConfig;
