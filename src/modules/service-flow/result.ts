export type FlowResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };

export const ok = <T>(data: T): FlowResult<T> => ({ ok: true, data });
export const fail = (httpStatus: number, code: string, message: string): FlowResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});
