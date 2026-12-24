export type PortHolder = { name: string; pid: number | null };
export const HOST: string;
export const DEFAULT_PORT: number;
export const RETRY_MS: number;
export function portHolder(port: number): Promise<PortHolder | null>;
export function describeHolder(h: PortHolder): string;
export function waitForPort(
  port: number,
  deps?: { find?: (port: number) => Promise<PortHolder | null>; sleep?: (ms: number) => Promise<void>; say?: (m: string) => void },
): Promise<void>;
