// Screen recording targets and options shared by main and renderer.

export interface DeviceTarget {
  kind: 'ios' | 'android';
  /** Simulator UDID or emulator serial. */
  id: string;
  name: string;
}

export interface TrimRange {
  /** Seconds from the start of the recording. */
  trimStart?: number;
  trimEnd?: number;
}

/** A simulator or emulator installed on this computer. */
export interface DeviceInfo extends DeviceTarget {
  os: string;
  running: boolean;
  /** Synapse booted it in this session; only such devices are shut down by Synapse. */
  startedBySynapse: boolean;
  /** Input can be sent from Synapse (Android); iOS opens its own window for interaction. */
  interactive: boolean;
  /** Android Virtual Device name. */
  avd?: string;
}

export type DeviceInput =
  | { type: 'tap'; x: number; y: number }
  | { type: 'swipe'; x1: number; y1: number; x2: number; y2: number; ms: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'back' | 'home' | 'recents' };
