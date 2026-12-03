export const DEFAULT_NODE_MAJOR = 22;
export const MIN_SUPPORTED_NODE_MAJOR = 18;
export const MAX_SUPPORTED_NODE_MAJOR = 26;

export const NVMRC_FILE = '.nvmrc';
export const NODE_VERSION_FILE = '.node-version';
export const TOOL_VERSIONS_FILE = '.tool-versions';
export const PACKAGE_JSON_FILE = 'package.json';
export const DOCKERFILE_FILE = 'Dockerfile';

export const TOOL_VERSIONS_NODE_NAMES: readonly string[] = ['nodejs', 'node'];

export const NODE_LTS_CODENAMES: Readonly<Record<string, number>> = {
  hydrogen: 18,
  iron: 20,
  jod: 22,
  krypton: 24,
};

export const LTS_ALIAS_PREFIX = 'lts/';
export const VERSION_MAJOR_PATTERN = /^v?(\d+)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?/;
export const RANGE_COMPARATOR_PATTERN = /^(>=|<=|>|<|=|\^|~)?\s*(v?\d+(?:\.(?:\d+|x|X|\*)){0,2})$/;
export const DOCKERFILE_NODE_PATTERNS: readonly RegExp[] = [
  /^\s*ARG\s+NODE_VERSION\s*=\s*["']?v?(\d+)/im,
  /^\s*FROM\s+(?:--\S+\s+)*(?:\S+\/)?node:(\d+)/im,
];
export const HYPHEN_RANGE_PATTERN = /^(\S+)\s+-\s+\S+$/;
export const SPACED_OPERATOR_PATTERN = /(>=|<=|>|<|=|\^|~)\s+/g;
export const VERSION_WILDCARDS: ReadonlySet<string> = new Set(['x', 'X', '*']);
