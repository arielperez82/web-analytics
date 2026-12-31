export const ok = (detail) => ({ status: 'ok', detail });
export const fail = (detail) => ({ status: 'fail', detail });
export const skip = (detail) => ({ status: 'skip', detail });
export const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
