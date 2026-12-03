export const describeError = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
