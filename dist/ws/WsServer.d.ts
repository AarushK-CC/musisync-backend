import { WebSocketServer } from "ws";
export declare class SyncWsServer {
    private readonly wss;
    private readonly clients;
    private readonly rooms;
    private syncInterval;
    private heartbeatInterval;
    private readonly heartbeatMs;
    private readonly heartbeatTimeoutMs;
    private readonly inactiveRoomTimeoutMs;
    constructor(wss: WebSocketServer);
    start(): void;
    private resolveClientId;
    stop(): void;
    private handleMessage;
    private handleDisconnect;
    private broadcast;
    private sendToClient;
    private send;
    private sendError;
    private isValidPlaybackUpdateMessage;
}
