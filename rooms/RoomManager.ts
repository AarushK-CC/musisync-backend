import { randomUUID } from "node:crypto";
import type { PlaylistRequest, RoomMember, RoomPlaybackState, RoomState, TrackRef } from "@musisync/types";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFile } from "node:fs/promises";

interface InternalRoom {
  state: RoomState;
  members: Set<string>;
  lastActivityAt: number;
  pendingRequests: PlaylistRequest[];
}

interface PersistedRoomSnapshot {
  roomId: string;
  playback: RoomPlaybackState;
  playlist: TrackRef[];
  hostClientId: string | null;
  lastActivityAt: number;
}

const makeDefaultPlayback = (): RoomPlaybackState => ({
  track: null,
  timestamp: 0,
  isPlaying: false,
  sentAt: 0,
  updatedAt: Date.now()
});

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly clientRoomMap = new Map<string, string>();
  private readonly roomMemberMeta = new Map<string, Map<string, RoomMember>>();
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(private readonly roomStateFile?: string) {
    this.restoreFromDisk();
  }

  createRoom(clientId: string, preferredRoomId?: string): RoomState {
    const roomId = preferredRoomId?.trim() || this.generateRoomId();
    if (this.rooms.has(roomId)) {
      throw new Error("Room already exists.");
    }

    const room: InternalRoom = {
      state: {
        roomId,
        hostClientId: clientId,
        playback: makeDefaultPlayback(),
        playlist: []
      },
      members: new Set([clientId]),
      lastActivityAt: Date.now(),
      pendingRequests: []
    };

    this.rooms.set(roomId, room);
    this.clientRoomMap.set(clientId, roomId);
    this.roomMemberMeta.set(
      roomId,
      new Map([
        [
          clientId,
          {
            id: clientId,
            isHost: true,
            connectionStatus: "connected"
          }
        ]
      ])
    );
    this.schedulePersist();
    return room.state;
  }

  joinRoom(roomId: string, clientId: string): RoomState {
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
    const meta = this.roomMemberMeta.get(roomId) ?? new Map<string, RoomMember>();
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

  leaveCurrentRoom(clientId: string): { roomId: string; newHostClientId: string | null } | null {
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

  getRoomForClient(clientId: string): RoomState | null {
    const roomId = this.clientRoomMap.get(clientId);
    if (!roomId) {
      return null;
    }
    return this.rooms.get(roomId)?.state ?? null;
  }

  getRoom(roomId: string): RoomState | null {
    return this.rooms.get(roomId)?.state ?? null;
  }

  getRoomMembers(roomId: string): RoomMember[] {
    return Array.from(this.roomMemberMeta.get(roomId)?.values() ?? []);
  }

  getRoomMemberIds(roomId: string): string[] {
    return Array.from(this.rooms.get(roomId)?.members ?? []);
  }

  updatePlayback(roomId: string, playback: Omit<RoomPlaybackState, "updatedAt">): RoomState | null {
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

  touchRoomForClient(clientId: string): void {
    const roomId = this.clientRoomMap.get(clientId);
    if (!roomId) {
      return;
    }
    const room = this.rooms.get(roomId);
    if (room) {
      room.lastActivityAt = Date.now();
    }
  }

  cleanupInactiveRooms(inactiveMs: number): Array<{ roomId: string; memberIds: string[] }> {
    const now = Date.now();
    const removed: Array<{ roomId: string; memberIds: string[] }> = [];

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

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  getPlaylist(roomId: string): TrackRef[] {
    return [...(this.rooms.get(roomId)?.state.playlist ?? [])];
  }

  proposeTrack(roomId: string, requestedBy: string, track: TrackRef): PlaylistRequest | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const request: PlaylistRequest = {
      requestId: randomUUID(),
      roomId,
      track,
      requestedBy
    };
    room.pendingRequests.push(request);
    room.lastActivityAt = Date.now();
    return request;
  }

  appendTrack(roomId: string, track: TrackRef): TrackRef[] | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.state.playlist.push(track);
    room.lastActivityAt = Date.now();
    this.schedulePersist();
    return [...room.state.playlist];
  }

  replacePlaylist(roomId: string, playlist: TrackRef[]): TrackRef[] | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.state.playlist = [...playlist];
    room.lastActivityAt = Date.now();
    this.schedulePersist();
    return [...room.state.playlist];
  }

  resolveTrackRequest(roomId: string, requestId: string, approved: boolean): TrackRef[] | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const idx = room.pendingRequests.findIndex((req) => req.requestId === requestId);
    if (idx < 0) return null;
    const [request] = room.pendingRequests.splice(idx, 1);
    if (approved) {
      room.state.playlist.push(request.track);
    }
    room.lastActivityAt = Date.now();
    this.schedulePersist();
    return [...room.state.playlist];
  }

  private serializeRooms(): PersistedRoomSnapshot[] {
    return Array.from(this.rooms.values()).map((room) => ({
      roomId: room.state.roomId,
      playback: room.state.playback,
      playlist: room.state.playlist,
      hostClientId: null,
      lastActivityAt: room.lastActivityAt
    }));
  }

  private restoreFromDisk(): void {
    if (!this.roomStateFile) {
      return;
    }
    try {
      const raw = readFileSync(this.roomStateFile, "utf8");
      const parsed = JSON.parse(raw) as PersistedRoomSnapshot[];
      for (const snapshot of parsed) {
        this.rooms.set(snapshot.roomId, {
          state: {
            roomId: snapshot.roomId,
            hostClientId: null,
            playback: snapshot.playback,
            playlist: snapshot.playlist ?? []
          },
          members: new Set<string>(),
          lastActivityAt: snapshot.lastActivityAt || Date.now(),
          pendingRequests: []
        });
        this.roomMemberMeta.set(snapshot.roomId, new Map());
      }
    } catch {
      // No backup yet or malformed file; start with empty state.
    }
  }

  private schedulePersist(): void {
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

  private async persistToDisk(): Promise<void> {
    if (!this.roomStateFile) {
      return;
    }
    try {
      mkdirSync(dirname(this.roomStateFile), { recursive: true });
      await writeFile(this.roomStateFile, JSON.stringify(this.serializeRooms(), null, 2), "utf8");
    } catch {
      // Best-effort persistence; keep runtime flow resilient.
    }
  }

  private syncHostFlags(roomId: string, hostClientId: string | null): void {
    const members = this.roomMemberMeta.get(roomId);
    if (!members) {
      return;
    }
    for (const member of members.values()) {
      member.isHost = member.id === hostClientId;
    }
  }

  private generateRoomId(): string {
    let roomId = "";
    do {
      roomId = Math.random().toString(36).slice(2, 8).toUpperCase();
    } while (this.rooms.has(roomId));
    return roomId;
  }
}
