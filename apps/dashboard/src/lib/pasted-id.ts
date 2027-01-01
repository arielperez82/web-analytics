const PASTED_ID = /^pasted-[0-9a-f]{8}$/;

export const PASTED_PROJECT_ENDED =
  "This project was pasted in for an earlier sign-in, or by someone else. Add it again to see it.";

export const newPastedId = (): string => `pasted-${crypto.randomUUID().slice(0, 8)}`;

export const isPastedId = (id: string): boolean => PASTED_ID.test(id);
