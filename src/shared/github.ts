export type GitHubStatus = { state: 'missing' } | { state: 'signed_out' } | { state: 'ready'; login: string };

export interface GitHubRepo {
  fullName: string;
  description: string;
  private: boolean;
  updatedAt: string;
  language: string | null;
}
