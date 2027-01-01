const PASTED_ID = /^pasted-[0-9a-f]{8}$/;

export const isPastedId = (id: string): boolean => PASTED_ID.test(id);
