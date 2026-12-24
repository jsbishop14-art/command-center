export type LockOwner = { name: string; pid: number | null; started: string };
export const DEFAULT_LOCK: string;
export function lockPath(): string;
export function isRunning(pid: number): boolean;
export function lockHolder(): LockOwner | null;
export function tryAcquire(name: string, pid?: number): { ok: true } | { ok: false; holder: LockOwner };
export function release(pid?: number): boolean;
