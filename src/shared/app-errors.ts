/** An error a mobile app reported while running on a simulator or emulator. */
export interface AppError {
  id: string;
  message: string;
  /** How often it happened since the app started. */
  count: number;
  at: string;
  /** Where it comes from in the project, relative to the repository; null when only libraries are involved. */
  file: string | null;
  line: number | null;
  /** The project's own calls that led to it, nearest first. */
  frames: { file: string; line: number; name: string }[];
}

export interface AppErrorWatch {
  repoId: string;
  device: string;
  /** `replaced`: another debugger, such as React Native DevTools, took the app's only connection. */
  state: 'connecting' | 'watching' | 'replaced' | 'lost' | 'off';
  errors: AppError[];
}
