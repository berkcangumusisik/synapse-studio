/** A shell the user opened in one of their repositories. Agents have no access to it. */
export interface TerminalInfo {
  id: string;
  /** The shell's name, e.g. "zsh". */
  shell: string;
  repo: string;
}
export type TerminalEvent = { id: string; data: string } | { id: string; exitCode: number };
