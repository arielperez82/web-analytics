export const DEFAULT_PATH_DEPTH = 3;
export const MAX_PATH_DEPTH = 5;
export const MAX_FLOW_PAGES_PER_STEP = 10;

export const isPathDepth = (value: string): boolean => /^[1-9]$/.test(value) && Number(value) <= MAX_PATH_DEPTH;
