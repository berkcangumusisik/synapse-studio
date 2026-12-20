# Security Policy

Synapse Studio runs coding agents on your repositories, so we take security reports seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's
[private vulnerability reporting](https://github.com/berkcangumusisik/synapse-studio/security/advisories/new)
with steps to reproduce, the affected version or commit, and the impact you see. You will get an answer
within a few days; fixes are released as soon as they are ready and credited if you wish.

## In scope

- An agent writing outside the selected repositories, reading secrets, or running shell commands it should not.
- Any path that reads, stores or forwards Claude or Codex credentials, or lets usage be billed to an API key.
- Preview or export isolation failures: loading remote content, leaking local paths or private data.
- Renderer-to-main privilege escalation through IPC or the preload bridge.

## Design commitments

Agents get an allowlisted environment and talk only over stdio; Synapse opens no network listeners;
previews load only loopback or app-owned files; Synapse never commits or pushes. See the README for details.
