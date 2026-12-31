export type Check = {
  readonly name: string;
  readonly status: 'fail' | 'ok' | 'skip' | 'warn';
  readonly detail: string;
};

type Finding = Omit<Check, 'name'>;

export const ok = (detail: string): Finding => ({ status: 'ok', detail });
export const fail = (detail: string): Finding => ({ status: 'fail', detail });
export const skip = (detail: string): Finding => ({ status: 'skip', detail });
export const warn = (detail: string): Finding => ({ status: 'warn', detail });

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
