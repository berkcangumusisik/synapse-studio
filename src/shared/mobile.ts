/** A connected repository that is a mobile app, and how to open it on a device. */
export interface MobileApp {
  framework: 'expo' | 'react-native' | 'flutter';
  /** Expo with its own development build; without one, Expo Go opens the project. */
  devClient: boolean;
  ios: { bundleId: string } | null;
  android: { package: string; scheme: string | null } | null;
  /** The running Metro bundler of exactly this project, whoever started it. */
  metro: string | null;
  /** Commands that build and install the app; "{device}" is replaced by the chosen device. */
  build: { ios: string | null; android: string | null };
}

/** `not_installed`: the app must be built first. `no_metro`: its bundler is not running. */
export type RunAppResult = 'opened' | 'not_installed' | 'no_metro';
