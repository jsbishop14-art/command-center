import { getSetting, setSetting } from "@/lib/kanban/state";

// What the app remembers about the EZ Binder connection, apart from the tokens and the client id,
// which live only in the secret store. No outside call here.

const STATUS_KEY = "ezc_status";
const TOOLS_KEY = "ezc_tools";

export type ConnectorState = "not_connected" | "connected" | "refused" | "reconnect";
export type ConnectorStatus = { state: ConnectorState; detail: string; at: string | null };

function read<T>(key: string, fallback: T): T {
  const raw = getSetting(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function connectorStatus(): ConnectorStatus {
  return read(STATUS_KEY, { state: "not_connected", detail: "", at: null });
}

export function setConnectorStatus(state: ConnectorState, detail: string, at: string): void {
  setSetting(STATUS_KEY, JSON.stringify({ state, detail, at }));
}

// The result of the last daily check of EZ Binder's tools.
export type ToolCheck = {
  checkedAt: string | null;
  blocked: string[]; // tools that differ from the contract
  lineItem: boolean; // create_expense accepts line_item_id (EZ-BINDER-CONNECTOR.md, "line_item_id")
};

export function toolCheck(): ToolCheck {
  return read(TOOLS_KEY, { checkedAt: null, blocked: [], lineItem: false });
}

export function setToolCheck(c: ToolCheck): void {
  setSetting(TOOLS_KEY, JSON.stringify(c));
}

export function blockedTools(): string[] {
  return toolCheck().blocked;
}
