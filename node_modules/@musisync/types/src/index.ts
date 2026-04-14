export type PlaybackSource = "youtube" | "audius" | "local";

export interface TrackRef {
  source: PlaybackSource;
  id: string;
  title?: string;
}

export interface RoomPlaybackState {
  track: TrackRef | null;
  timestamp: number;
  isPlaying: boolean;
  sentAt: number;
  updatedAt: number;
}

export interface RoomState {
  roomId: string;
  hostClientId: string | null;
  playback: RoomPlaybackState;
  playlist: TrackRef[];
}

export interface RoomMember {
  id: string;
  isHost: boolean;
  connectionStatus: "connected" | "disconnected";
}

export interface PlaylistRequest {
  requestId: string;
  roomId: string;
  track: TrackRef;
  requestedBy: string;
}

export type ClientToServerMessage =
  | {
      type: "room:create";
      payload?: { preferredRoomId?: string };
    }
  | {
      type: "room:join";
      payload: { roomId: string };
    }
  | {
      type: "playback:update";
      payload: {
        roomId: string;
        state: {
          track: TrackRef | null;
          timestamp: number;
          isPlaying: boolean;
          sentAt: number;
        };
      };
    }
  | {
      type: "playback:sync-request";
      payload: { roomId: string };
    }
  | {
      type: "ping";
      payload?: { sentAt?: number; t?: number };
    }
  | {
      type: "playlist:propose";
      payload: { roomId: string; track: TrackRef };
    }
  | {
      type: "playlist:approve";
      payload: { roomId: string; requestId: string; approved: boolean };
    }
  | {
      type: "playlist:replace";
      payload: { roomId: string; playlist: TrackRef[] };
    };

export type ServerToClientMessage =
  | {
      type: "room:created";
      payload: { room: RoomState; clientId: string; members: RoomMember[] };
    }
  | {
      type: "room:joined";
      payload: { room: RoomState; clientId: string; members: RoomMember[] };
    }
  | {
      type: "room:user-joined";
      payload: { roomId: string; clientId: string; members: RoomMember[] };
    }
  | {
      type: "room:user-left";
      payload: { roomId: string; clientId: string; newHostClientId: string | null; members: RoomMember[] };
    }
  | {
      type: "room:closed";
      payload: { roomId: string; reason: "inactive_timeout" | "empty_room" };
    }
  | {
      type: "playback:updated";
      payload: { roomId: string; state: RoomPlaybackState };
    }
  | {
      type: "playback:sync-state";
      payload: { roomId: string; state: RoomPlaybackState };
    }
  | {
      type: "error";
      payload: { code: string; message: string };
    }
  | {
      type: "pong";
      payload: { sentAt?: number; t?: number; receivedAt: number };
    }
  | {
      type: "playlist:request";
      payload: PlaylistRequest;
    }
  | {
      type: "playlist:request-resolved";
      payload: { roomId: string; requestId: string; approved: boolean };
    }
  | {
      type: "playlist:updated";
      payload: { roomId: string; playlist: TrackRef[] };
    };
