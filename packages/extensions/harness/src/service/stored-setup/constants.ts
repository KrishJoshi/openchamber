export const STORED_SETUP_DIR_NAME = 'setup';
export const STORED_SETUP_INDEX_FILE = 'setup.json';
export const STORED_SETUP_FILES_DIR = 'files';
export const STORED_SETUP_VERSION = 1;
export const STORED_SETUP_JSON_INDENT = 2;
export const HARNESS_DIR_RELPATH = '.harness';
export const STORED_SETUP_MAX_FILES = 50;
export const STORED_SETUP_MAX_FILE_BYTES = 1_000_000;
export const IMPORT_BRANCH_REF_GLOB = 'refs/heads/harness/setup*';
export const HARNESS_PATH_REFERENCE = /(^|[\s'"=:])\.harness\//g;

export const NO_STORED_SETUP_MESSAGE = 'This project has no stored Harness setup. Run setup first.';
export const NOTHING_TO_SAVE_MESSAGE = 'The repository already contains this setup; there was nothing to commit.';
