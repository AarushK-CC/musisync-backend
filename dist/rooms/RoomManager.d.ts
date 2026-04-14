import type { RoomMember, RoomPlaybackState, RoomState } from "@musisync/types";
export declare class RoomManager {
    private readonly roomStateFile?;
    private readonly rooms;
    private readonly clientRoomMap;
    private readonly roomMemberMeta;
    private persistTimer;
    constructor(roomStateFile?: string | undefined);
    createRoom(clientId: string, preferredRoomId?: string): RoomState;
    joinRoom(roomId: string, clientId: string): RoomState;
    leaveCurrentRoom(clientId: string): {
        roomId: string;
        newHostClientId: string | null;
    } | null;
    getRoomForClient(clientId: string): RoomState | null;
    getRoom(roomId: string): RoomState | null;
    getRoomMembers(roomId: string): RoomMember[];
    getRoomMemberIds(roomId: string): string[];
    updatePlayback(roomId: string, playback: Omit<RoomPlaybackState, "updatedAt">): RoomState | null;
    touchRoomForClient(clientId: string): void;
    cleanupInactiveRooms(inactiveMs: number): Array<{
        roomId: string;
        memberIds: string[];
    }>;
    getActiveRoomCount(): number;
    private serializeRooms;
    private restoreFromDisk;
    private schedulePersist;
    private persistToDisk;
    private syncHostFlags;
    private generateRoomId;
}
