import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFile } from "node:fs/promises";
const makeDefaultPlayback = () => ({
    track: null,
    timestamp: 0,
    isPlaying: false,
    sentAt: 0,
    updatedAt: Date.now()
});
export class RoomManager {
    roomStateFile;
    rooms = new Map();
    clientRoomMap = new Map();
    roomMemberMeta = new Map();
    persistTimer = null;
    constructor(roomStateFile) {
        this.roomStateFile = roomStateFile;
        this.restoreFromDisk();
    }
    createRoom(clientId, preferredRoomId) {
        const roomId = preferredRoomId?.trim() || this.generateRoomId();
        if (this.rooms.has(roomId)) {
            throw new Error("Room already exists.");
        }
        const room = {
            state: {
                roomId,
                hostClientId: clientId,
                playback: makeDefaultPlayback()
            },
            members: new Set([clientId]),
            lastActivityAt: Date.now()
        };
        this.rooms.set(roomId, room);
        this.clientRoomMap.set(clientId, roomId);
        this.roomMemberMeta.set(roomId, new Map([
            [
                clientId,
                {
                    id: clientId,
                    isHost: true,
                    connectionStatus: "connected"
                }
            ]
        ]));
        this.schedulePersist();
        return room.state;
    }
    joinRoom(roomId, clientId) {
        const room = this.rooms.get(roomId);
        if (!room) {
            throw new Error("Room not found.");
        }
        room.members.add(clientId);
        this.clientRoomMap.set(clientId, roomId);
        room.lastActivityAt = Date.now();
        if (!room.state.hostClientId || !room.members.has(room.state.hostClientId)) {
            room.state.hostClientId = clientId;
        }
        const meta = this.roomMemberMeta.get(roomId) ?? new Map();
        meta.set(clientId, {
            id: clientId,
            isHost: room.state.hostClientId === clientId,
            connectionStatus: "connected"
        });
        this.roomMemberMeta.set(roomId, meta);
        this.syncHostFlags(roomId, room.state.hostClientId);
        this.schedulePersist();
        return room.state;
    }
    leaveCurrentRoom(clientId) {
        const roomId = this.clientRoomMap.get(clientId);
        if (!roomId) {
            return null;
        }
        const room = this.rooms.get(roomId);
        if (!room) {
            this.clientRoomMap.delete(clientId);
            return null;
        }
        room.members.delete(clientId);
        this.clientRoomMap.delete(clientId);
        room.lastActivityAt = Date.now();
        this.roomMemberMeta.get(roomId)?.delete(clientId);
        if (room.state.hostClientId === clientId) {
            room.state.hostClientId = room.members.values().next().value ?? null;
        }
        this.syncHostFlags(roomId, room.state.hostClientId);
        if (room.members.size === 0) {
            this.rooms.delete(roomId);
            this.roomMemberMeta.delete(roomId);
            this.schedulePersist();
            return { roomId, newHostClientId: null };
        }
        this.schedulePersist();
        return { roomId, newHostClientId: room.state.hostClientId };
    }
    getRoomForClient(clientId) {
        const roomId = this.clientRoomMap.get(clientId);
        if (!roomId) {
            return null;
        }
        return this.rooms.get(roomId)?.state ?? null;
    }
    getRoom(roomId) {
        return this.rooms.get(roomId)?.state ?? null;
    }
    getRoomMembers(roomId) {
        return Array.from(this.roomMemberMeta.get(roomId)?.values() ?? []);
    }
    getRoomMemberIds(roomId) {
        return Array.from(this.rooms.get(roomId)?.members ?? []);
    }
    updatePlayback(roomId, playback) {
        const room = this.rooms.get(roomId);
        if (!room) {
            return null;
        }
        room.state.playback = {
            ...playback,
            updatedAt: Date.now()
        };
        room.lastActivityAt = Date.now();
        this.schedulePersist();
        return room.state;
    }
    touchRoomForClient(clientId) {
        const roomId = this.clientRoomMap.get(clientId);
        if (!roomId) {
            return;
        }
        const room = this.rooms.get(roomId);
        if (room) {
            room.lastActivityAt = Date.now();
        }
    }
    cleanupInactiveRooms(inactiveMs) {
        const now = Date.now();
        const removed = [];
        for (const [roomId, room] of this.rooms.entries()) {
            const inactiveFor = now - room.lastActivityAt;
            if (inactiveFor < inactiveMs) {
                continue;
            }
            const memberIds = Array.from(room.members);
            removed.push({ roomId, memberIds });
            this.rooms.delete(roomId);
            this.roomMemberMeta.delete(roomId);
            for (const memberId of memberIds) {
                this.clientRoomMap.delete(memberId);
            }
        }
        if (removed.length > 0) {
            this.schedulePersist();
        }
        return removed;
    }
    getActiveRoomCount() {
        return this.rooms.size;
    }
    serializeRooms() {
        return Array.from(this.rooms.values()).map((room) => ({
            roomId: room.state.roomId,
            playback: room.state.playback,
            hostClientId: null,
            lastActivityAt: room.lastActivityAt
        }));
    }
    restoreFromDisk() {
        if (!this.roomStateFile) {
            return;
        }
        try {
            const raw = readFileSync(this.roomStateFile, "utf8");
            const parsed = JSON.parse(raw);
            for (const snapshot of parsed) {
                this.rooms.set(snapshot.roomId, {
                    state: {
                        roomId: snapshot.roomId,
                        hostClientId: null,
                        playback: snapshot.playback
                    },
                    members: new Set(),
                    lastActivityAt: snapshot.lastActivityAt || Date.now()
                });
                this.roomMemberMeta.set(snapshot.roomId, new Map());
            }
        }
        catch {
            // No backup yet or malformed file; start with empty state.
        }
    }
    schedulePersist() {
        if (!this.roomStateFile) {
            return;
        }
        if (this.persistTimer) {
            clearTimeout(this.persistTimer);
        }
        this.persistTimer = setTimeout(() => {
            void this.persistToDisk();
        }, 250);
    }
    async persistToDisk() {
        if (!this.roomStateFile) {
            return;
        }
        try {
            mkdirSync(dirname(this.roomStateFile), { recursive: true });
            await writeFile(this.roomStateFile, JSON.stringify(this.serializeRooms(), null, 2), "utf8");
        }
        catch {
            // Best-effort persistence; keep runtime flow resilient.
        }
    }
    syncHostFlags(roomId, hostClientId) {
        const members = this.roomMemberMeta.get(roomId);
        if (!members) {
            return;
        }
        for (const member of members.values()) {
            member.isHost = member.id === hostClientId;
        }
    }
    generateRoomId() {
        let roomId = "";
        do {
            roomId = Math.random().toString(36).slice(2, 8).toUpperCase();
        } while (this.rooms.has(roomId));
        return roomId;
    }
}
