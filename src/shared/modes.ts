// What the user wants (intent), how agents work together (strategy), how much effort to spend (preset),
// and which specialist roles take part. Kept separate so the composer stays one simple box.

export const INTENTS = [
  'chat',
  'ask', 'explore', 'brainstorm', 'research', 'plan', 'architecture', 'impact', 'estimate',
  'build', 'integrate', 'migrate', 'refactor', 'debug', 'test', 'review', 'translate', 'document', 'health',
] as const;
export type Intent = (typeof INTENTS)[number];

/** Intents that end with an answer: nothing is written, no approval step. */
export const ANSWER_INTENTS: readonly Intent[] = ['ask', 'explore', 'brainstorm', 'research', 'architecture', 'impact', 'estimate', 'health'];

/** Direct chat, like Claude Code: ask before each edit, accept edits, or read-only planning. */
export const CHAT_PERMISSIONS = ['ask', 'accept', 'plan'] as const;
export type ChatPermission = (typeof CHAT_PERMISSIONS)[number];

export const STRATEGIES = ['cross', 'cross-swap', 'arena', 'debate', 'consensus'] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const PRESETS = ['eco', 'balanced', 'quality'] as const;
export type Preset = (typeof PRESETS)[number];

export interface PresetSettings {
  claudeModel: string;
  claudeEffort: string;
  codexEffort: string;
  /** Correction rounds after review. */
  reviewRounds: number;
}

export const PRESET_SETTINGS: Record<Preset, PresetSettings> = {
  eco: { claudeModel: 'haiku', claudeEffort: 'low', codexEffort: 'low', reviewRounds: 1 },
  // Empty model: the CLI's own default.
  balanced: { claudeModel: '', claudeEffort: 'medium', codexEffort: 'medium', reviewRounds: 2 },
  quality: { claudeModel: 'opus', claudeEffort: 'high', codexEffort: 'high', reviewRounds: 2 },
};

export interface RoleProfile {
  id: string;
  /** Instructions given to the agent, in English. */
  instructions: string;
  /** Roles that only read and report. */
  readOnly: boolean;
  /** Paths (relative, folders end with /) the role should focus on; empty = whole repository. */
  focus: string[];
  expectedOutput: string;
  doneWhen: string;
}

export const ROLES: RoleProfile[] = [
  { id: 'product', readOnly: true, focus: [], instructions: 'Act as a product planner: clarify the user problem, scope and acceptance criteria.', expectedOutput: 'User stories with acceptance criteria.', doneWhen: 'Every requirement has a testable criterion.' },
  { id: 'architect', readOnly: true, focus: [], instructions: 'Act as a software architect: name affected modules, boundaries, data flow and risks; prefer reusing existing code.', expectedOutput: 'Short design with affected files and trade-offs.', doneWhen: 'Risks and alternatives are stated.' },
  { id: 'designer', readOnly: false, focus: [], instructions: 'Act as a UI designer: keep layouts accessible, consistent with existing tokens, and readable at 360 px.', expectedOutput: 'UI changes that follow the design system.', doneWhen: 'Screens work at phone and desktop widths.' },
  { id: 'frontend', readOnly: false, focus: [], instructions: 'Act as a frontend engineer: small components, typed props, no layout shift, keyboard access.', expectedOutput: 'Working UI code with tests where they exist.', doneWhen: 'Type checks and tests pass.' },
  { id: 'backend', readOnly: false, focus: [], instructions: 'Act as a backend engineer: validate inputs, keep APIs backwards compatible, handle errors explicitly.', expectedOutput: 'Server code with tests.', doneWhen: 'Endpoints are tested and documented.' },
  { id: 'mobile', readOnly: false, focus: [], instructions: 'Act as a mobile engineer: respect platform conventions, safe areas, dynamic type and offline states.', expectedOutput: 'Mobile UI and logic changes.', doneWhen: 'Works on phone and tablet sizes.' },
  { id: 'database', readOnly: false, focus: [], instructions: 'Act as a database engineer: migrations must be reversible and safe for existing data.', expectedOutput: 'Schema changes with migrations.', doneWhen: 'Migrations apply and roll back.' },
  { id: 'api', readOnly: false, focus: [], instructions: 'Act as an API designer: consistent naming, versioning, error shapes and examples.', expectedOutput: 'API contract and implementation.', doneWhen: 'Contract and code match.' },
  { id: 'qa', readOnly: true, focus: [], instructions: 'Act as QA: list edge cases, failure modes and missing tests; do not change code.', expectedOutput: 'A test plan with cases ranked by risk.', doneWhen: 'Each risky path has a case.' },
  { id: 'tests', readOnly: false, focus: [], instructions: 'Act as a test automation engineer: add focused, deterministic tests next to existing ones.', expectedOutput: 'New or updated tests.', doneWhen: 'Tests fail before and pass after the change.' },
  { id: 'l10n', readOnly: false, focus: [], instructions: 'Act as a localization engineer: no hard-coded strings, matching keys and placeholders, correct plurals, Turkish casing, dates and currency per locale.', expectedOutput: 'Translation keys and locale files updated.', doneWhen: 'Every locale has the same keys and placeholders.' },
  { id: 'a11y', readOnly: false, focus: [], instructions: 'Act as an accessibility engineer: semantic roles, labels, focus order, contrast and reduced motion.', expectedOutput: 'Accessible markup and fixes.', doneWhen: 'Keyboard and screen reader paths work.' },
  { id: 'performance', readOnly: false, focus: [], instructions: 'Act as a performance engineer: measure first, avoid needless work, keep bundles small.', expectedOutput: 'Targeted performance fixes with reasoning.', doneWhen: 'The slow path is measurably faster.' },
  { id: 'security', readOnly: true, focus: [], instructions: 'Act as a secure code reviewer: injection, auth, secrets, unsafe defaults; report, do not change code.', expectedOutput: 'Findings with severity, file and fix.', doneWhen: 'Every finding has evidence.' },
  { id: 'devops', readOnly: false, focus: [], instructions: 'Act as a DevOps engineer: reproducible builds, least privilege, no secrets in config.', expectedOutput: 'Build or CI changes.', doneWhen: 'The pipeline runs locally.' },
  { id: 'docs', readOnly: false, focus: [], instructions: 'Act as a technical writer: short, accurate docs next to the code they describe.', expectedOutput: 'Updated documentation.', doneWhen: 'Docs match the behaviour.' },
];

/** The team: one specialist per parallel Claude session. Ids match ROLES. */
export const DEVELOPER_ROLES = ['frontend', 'backend', 'mobile', 'tests'] as const;
export type DeveloperRole = (typeof DEVELOPER_ROLES)[number];
export const MAX_DEVELOPERS: number = DEVELOPER_ROLES.length;
export const isDeveloperRole = (value: unknown): value is DeveloperRole => (DEVELOPER_ROLES as readonly unknown[]).includes(value);

const ROLE_HINTS: [DeveloperRole, RegExp][] = [
  ['tests', /\b(tests?|specs?|e2e|qa)\b|__tests__|\.(test|spec)\./i],
  ['mobile', /\b(ios|android|mobile?|mobil|swift|kotlin|flutter|expo)\b|react.native|\.(swift|kt|dart)\b/i],
  ['backend', /\b(api|server|backend|db|database|migrations?|sql|core|services?|routes?)\b|\.(go|py|rb|java|rs|sql)\b/i],
  ['frontend', /\b(ui|web|frontend|components?|pages?|views?|styles?|css|renderer|aray[uü]z)\b|\.(tsx|jsx|css|scss|vue|svelte|html)\b/i],
];
/** Best matching specialist for a piece of work, or null when the text says nothing about it. */
export const guessRole = (text: string): DeveloperRole | null => ROLE_HINTS.find(([, re]) => re.test(text))?.[0] ?? null;

export interface TaskMode {
  intent: Intent;
  strategy: Strategy;
  preset: Preset;
  roles: string[];
  /** How many Claude developers may work in parallel when the plan splits cleanly. */
  developers: number;
  /** Used by direct chats only. */
  permission: ChatPermission;
}

export const DEFAULT_MODE: TaskMode = { intent: 'build', strategy: 'cross', preset: 'balanced', roles: [], developers: 4, permission: 'ask' };

export const INTENT_PROMPTS: Record<Exclude<Intent, 'chat'>, string> = {
  ask: 'Answer the question about the code. Be concise and cite files.',
  explore: 'Explore the code and explain how the relevant parts work, citing files.',
  brainstorm: 'Brainstorm options with trade-offs. Do not plan implementation details yet.',
  research: 'Research the question from the code and docs in the repositories; say what is unknown.',
  plan: 'Plan the change.',
  architecture: 'Describe the architecture involved: modules, boundaries, data flow, risks.',
  impact: 'Analyse the impact of the described change: affected files, callers, tests and risks.',
  estimate: 'Estimate the work: break it into steps with relative size and risk.',
  build: 'Plan the implementation of this feature.',
  integrate: 'Plan the integration of this service or library.',
  migrate: 'Plan this migration so that existing data and users are safe.',
  refactor: 'Plan this refactor without changing behaviour.',
  debug: 'Find the root cause of this bug from the code and plan the fix.',
  test: 'Plan the tests to add or fix.',
  review: 'Review the current changes.',
  translate: 'Plan the localization changes.',
  document: 'Plan the documentation changes.',
  health: 'Report on project health: structure, tests, dependencies, localization and risky areas.',
};
