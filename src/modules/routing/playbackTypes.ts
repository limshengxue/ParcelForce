import type { MutableRefObject } from "react";
import type { RoadPosition } from "@/modules/navigation/types";

export interface PlaybackPreferences {
  mode: "2d" | "3d";
  plan: "before" | "after";
  driver: string;
  follow: boolean;
  speed: number;
}
/** A time span along cumulative road distance; equal distances represent waiting/service. */
export interface PlaybackSpan {
  startMin: number;
  endMin: number;
  fromMeters: number;
  toMeters: number;
}
export interface PlaybackTrack {
  id: string;
  label: string;
  color: string;
  startPosition: RoadPosition;
  road: RoadPosition[];
  distances: number[];
  spans: PlaybackSpan[];
  stops: { position: RoadPosition; label: string }[];
}
export interface PlaybackPose {
  position: RoadPosition;
  /** Radians clockwise from north. */
  bearing: number;
}
export interface RouteSceneProps {
  tracks: PlaybackTrack[];
  timeRef: MutableRefObject<number>;
  followId: string | null;
  fitRevision: number;
  onUnavailable: (message: string) => void;
  onReady: () => void;
}
