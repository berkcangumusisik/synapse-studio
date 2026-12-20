// Device previews, dev servers and prototypes, shared by core, main and renderer.

export interface DevServerStatus {
  repoId: string;
  state: 'starting' | 'running' | 'stopping' | 'stopped' | 'error';
  /** Always a loopback URL. */
  url: string | null;
  command: string;
  output: string;
}

export interface DevicePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  scale: number;
  mobile: boolean;
}

export const DEVICES: DevicePreset[] = [
  { id: 'phone', label: 'iPhone 15', width: 393, height: 852, scale: 3, mobile: true },
  { id: 'android', label: 'Pixel 8', width: 412, height: 915, scale: 2.625, mobile: true },
  { id: 'phone-small', label: '360 px', width: 360, height: 780, scale: 2, mobile: true },
  { id: 'tablet', label: 'iPad Air', width: 820, height: 1180, scale: 2, mobile: true },
  { id: 'desktop', label: 'Desktop', width: 1440, height: 900, scale: 1, mobile: false },
];

export interface PreviewSpec {
  /** http://127.0.0.1:port/… or file:// inside the app's prototypes folder. */
  url: string;
  device: string;
  landscape: boolean;
  locale: string;
  colorScheme: 'light' | 'dark';
}

export interface PreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type VariantKey = 'A' | 'B' | 'C' | 'D';

export interface PrototypeVariant {
  key: VariantKey;
  provider: 'claude' | 'codex';
  /** Model alias or name; empty for the CLI default. */
  model: string;
  direction: string;
  status: 'pending' | 'generating' | 'ready' | 'failed' | 'stopped';
  note: string;
  error?: string;
  /** For D: how A–C were combined. */
  combinedFrom?: string;
}

export interface PrototypeSet {
  id: string;
  brief: string;
  device: string;
  locale: string;
  repoId: string | null;
  status: 'draft' | 'generating' | 'ready';
  variants: PrototypeVariant[];
  chosen: VariantKey | null;
  createdAt: string;
  updatedAt: string;
}

/** A document copied into the app's own folder for device preview. */
export interface DocumentEntry {
  id: string;
  name: string;
  kind: 'pdf' | 'html';
  file: string;
  addedAt: string;
  /** Absolute path inside the app-owned documents folder. */
  path: string;
}
