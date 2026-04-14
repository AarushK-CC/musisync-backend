import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { RoomManager } from "../rooms/RoomManager.js";
import { serverLogger } from "../src/logger.js";
import { serverConfig } from "../src/config.js";
export class SyncWsServer {
    wss;
    clients = new Map();
    rooms = new RoomManager(serverConfig.roomStateFile);
    syncInterval = null;
    heartbeatInterval = null;
    heartbeatMs = 10000;
    heartbeatTimeoutMs = 25000;
    inactiveRoomTimeoutMs = 1000 * 60 * serverConfig.roomTimeoutMinutes;
    constructor(wss) {
        this.wss = wss;
    }
    start() {
        this.wss.on("connection", (socket, request) => {
            const clientId = this.resolveClientId(request.url);
            this.clients.set(clientId, {
                id: clientId,
                socket,
                isAlive: true,
                lastPongAt: Date.now()
            });
            socket.on("pong", () => {
                const client = this.clients.get(clientId);
                if (client) {
                    client.isAlive = true;
                    client.lastPongAt = Date.now();
                }
            });
            socket.on("message", (raw) => {
                this.handleMessage(clientId, raw.toString());
            });
            socket.on("close", () => {
                this.handleDisconnect(clientId);
            });
            serverLogger.info("client_connected", { clientId });
        });
        // Broadcast periodic sync snapshots for drift correction.
        this.syncInterval = setInterval(() => {
            for (const client of this.clients.values()) {
                const room = this.rooms.getRoomForClient(client.id);
                if (!room) {
                    continue;
                }
                this.send(client.socket, {
                    type: "playback:sync-state",
                    payload: { roomId: room.roomId, state: room.playback }
                });
            }
        }, 3000);
        this.heartbeatInterval = setInterval(() => {
            const now = Date.now();
            for (const client of this.clients.values()) {
                if (now - client.lastPongAt > this.heartbeatTimeoutMs) {
                    serverLogger.warn("client_heartbeat_timeout", { clientId: client.id });
                    client.socket.terminate();
                    this.handleDisconnect(client.id);
                    continue;
                }
                if (!client.isAlive) {
                    continue;
                }
                client.isAlive = false;
                if (client.socket.readyState === WebSocket.OPEN) {
                    client.socket.ping();
                }
            }
            const removedRooms = this.rooms.cleanupInactiveRooms(this.inactiveRoomTimeoutMs);
            for (const room of removedRooms) {
                for (const memberId of room.memberIds) {
                    this.sendToClient(memberId, {
                        type: "room:closed",
                        payload: { roomId: room.roomId, reason: "inactive_timeout" }
                    });
                }
            }
        }, this.heartbeatMs);
    }
    resolveClientId(urlPath) {
        if (!urlPath) {
            return randomUUID();
        }
        try {
            const parsed = new URL(urlPath, "http://localhost");
            const sid = parsed.searchParams.get("sid");
            if (sid && !this.clients.has(sid)) {
                return sid;
            }
        }
        catch {
            // Ignore malformed URL and fallback to random ID.
        }
        return randomUUID();
    }
    stop() {
        if (this.syncInterval) {
            clearInterval(this.syncInterval);
            this.syncInterval = null;
        }
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
    }
    handleMessage(clientId, rawMessage) {
        let message;
        try {
            message = JSON.parse(rawMessage);
        }
        catch {
            this.sendError(clientId, "bad_request", "Invalid JSON payload.");
            return;
        }
        this.rooms.touchRoomForClient(clientId);
        switch (message.type) {
            case "room:create": {
                if (this.rooms.getActiveRoomCount() >= serverConfig.maxActiveRooms) {
                    this.sendError(clientId, "server_full", `Room capacity reached. ${serverConfig.localFallbackHint}`);
                    return;
                }
                try {
                    const room = this.rooms.createRoom(clientId, message.payload?.preferredRoomId);
                    this.sendToClient(clientId, {
                        type: "room:created",
                        payload: {
                            room,
                            clientId,
                            members: this.rooms.getRoomMembers(room.roomId)
                        }
                    });
                }
                catch (error) {
                    serverLogger.warn("room_create_failed", { clientId, error: error.message });
                    this.sendError(clientId, "room_create_failed", error.message);
                }
                return;
            }
            case "room:join": {
                if (this.rooms.getActiveRoomCount() >= serverConfig.maxActiveRooms) {
                    this.sendError(clientId, "server_full", `Server is at capacity. ${serverConfig.localFallbackHint}`);
                    return;
                }
                if (!message.payload?.roomId?.trim()) {
                    this.sendError(clientId, "invalid_room_id", "Room code is required.");
                    return;
                }
                try {
                    const room = this.rooms.joinRoom(message.payload.roomId.trim().toUpperCase(), clientId);
                    this.sendToClient(clientId, {
                        type: "room:joined",
                        payload: {
                            room,
                            clientId,
                            members: this.rooms.getRoomMembers(room.roomId)
                        }
                    });
                    this.broadcast(room.roomId, {
                        type: "room:user-joined",
                        payload: {
                            roomId: room.roomId,
                            clientId,
                            members: this.rooms.getRoomMembers(room.roomId)
                        }
                    });
                }
                catch (error) {
                    serverLogger.warn("room_join_failed", { clientId, error: error.message });
                    this.sendError(clientId, "room_join_failed", error.message);
                }
                return;
            }
            case "playback:update": {
                if (!this.isValidPlaybackUpdateMessage(message)) {
                    this.sendError(clientId, "invalid_playback_update", "Malformed playback update payload.");
                    return;
                }
                const roomId = message.payload.roomId.trim().toUpperCase();
                const room = this.rooms.getRoom(roomId);
                if (!room) {
                    this.sendError(clientId, "room_missing", "Room not found.");
                    return;
                }
                if (room.hostClientId !== clientId) {
                    serverLogger.warn("host_violation", { clientId, roomId });
                    this.sendError(clientId, "not_host", "Only host can update playback state.");
                    return;
                }
                const updatedRoom = this.rooms.updatePlayback(roomId, message.payload.state);
                if (!updatedRoom) {
                    this.sendError(clientId, "room_missing", "Room not found.");
                    return;
                }
                this.broadcast(roomId, {
                    type: "playback:updated",
                    payload: {
                        roomId,
                        state: updatedRoom.playback
                    }
                });
                return;
            }
            case "playback:sync-request": {
                if (!message.payload?.roomId?.trim()) {
                    this.sendError(clientId, "invalid_room_id", "Room code is required.");
                    return;
                }
                const room = this.rooms.getRoom(message.payload.roomId.trim().toUpperCase());
                if (!room) {
                    this.sendError(clientId, "room_missing", "Room not found.");
                    return;
                }
                this.sendToClient(clientId, {
                    type: "playback:sync-state",
                    payload: {
                        roomId: room.roomId,
                        state: room.playback
                    }
                });
                return;
            }
            case "ping": {
                const client = this.clients.get(clientId);
                if (client) {
                    client.lastPongAt = Date.now();
                    client.isAlive = true;
                }
                this.sendToClient(clientId, {
                    type: "pong",
                    payload: {
                        sentAt: message.payload?.sentAt,
                        t: message.payload?.t,
                        receivedAt: Date.now()
                    }
                });
                return;
            }
            default: {
                this.sendError(clientId, "unknown_message", "Unsupported message type.");
            }
        }
    }
    handleDisconnect(clientId) {
        const leaveResult = this.rooms.leaveCurrentRoom(clientId);
        this.clients.delete(clientId);
        serverLogger.info("client_disconnected", { clientId });
        if (!leaveResult) {
            return;
        }
        this.broadcast(leaveResult.roomId, {
            type: "room:user-left",
            payload: {
                roomId: leaveResult.roomId,
                clientId,
                newHostClientId: leaveResult.newHostClientId,
                members: this.rooms.getRoomMembers(leaveResult.roomId)
            }
        });
        if (!leaveResult.newHostClientId) {
            this.broadcast(leaveResult.roomId, {
                type: "room:closed",
                payload: { roomId: leaveResult.roomId, reason: "empty_room" }
            });
        }
    }
    broadcast(roomId, message) {
        const memberIds = this.rooms.getRoomMemberIds(roomId);
        for (const memberId of memberIds) {
            this.sendToClient(memberId, message);
        }
    }
    sendToClient(clientId, message) {
        const context = this.clients.get(clientId);
        if (!context) {
            return;
        }
        this.send(context.socket, message);
    }
    send(socket, message) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    }
    sendError(clientId, code, message) {
        this.sendToClient(clientId, {
            type: "error",
            payload: { code, message }
        });
    }
    isValidPlaybackUpdateMessage(message) {
        const payload = message.payload;
        if (!payload?.roomId?.trim()) {
            return false;
        }
        const state = payload.state;
        if (!state || typeof state.isPlaying !== "boolean") {
            return false;
        }
        if (!Number.isFinite(state.timestamp) || state.timestamp < 0) {
            return false;
        }
        if (!Number.isFinite(state.sentAt) || state.sentAt < 0) {
            return false;
        }
        if (state.track) {
            if (!state.track.id || !state.track.source) {
                return false;
            }
            if (!["youtube", "audius", "local"].includes(state.track.source)) {
                return false;
            }
        }
        return true;
    }
}
