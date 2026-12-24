// The EZ Binder tools Command Center may call: the whole list (EZ-BINDER-CONNECTOR.md, "Tools used").
// Any other name is refused before it leaves the app. `required` is what the contract says each tool
// needs; the daily check compares it with what EZ Binder publishes. null = the contract does not
// say, so only the name is checked. `write` tools need Josh's approval of that exact item.

type ToolDef = { required: readonly string[] | null; write: boolean };

export const TOOLS = {
  list_projects: { required: [], write: false },
  get_project: { required: ["project_id"], write: false },
  get_project_team: { required: ["project_id"], write: false },
  get_schedule: { required: ["from", "to"], write: false },
  find_missing_daily_logs: { required: ["from", "to"], write: false },
  list_daily_logs: { required: ["project_id", "from", "to"], write: false },
  list_punch_items: { required: ["project_id"], write: false },
  search_contacts: { required: ["query"], write: false },
  search_subcontractors: { required: ["query"], write: false },
  list_expenses: { required: ["from", "to"], write: false },
  list_open_receivables: { required: [], write: false },
  list_estimates: { required: [], write: false },

  add_punch_item: { required: ["project_id", "title"], write: true },
  add_contact: { required: ["contact_type"], write: true },
  create_appointment: { required: ["title", "day", "start_time", "end_time"], write: true },
  create_expense: { required: ["project_id", "supplier", "amount", "expense_date"], write: true },
  start_file_upload: { required: null, write: true },
  attach_expense_receipt: { required: null, write: true },
  prepare_payment: { required: ["project_id", "amount", "method"], write: true },
  approve_prepared_payment: { required: ["prepared_payment_id", "person_said"], write: true },
  discard_prepared_payment: { required: ["prepared_payment_id"], write: true },
} as const satisfies Record<string, ToolDef>;

export type ToolName = keyof typeof TOOLS;
export type WriteTool = { [K in ToolName]: (typeof TOOLS)[K]["write"] extends true ? K : never }[ToolName];
export type ReadTool = Exclude<ToolName, WriteTool>;

export function isAllowedTool(name: string): name is ToolName {
  return Object.hasOwn(TOOLS, name);
}

// Arguments the contract says never to send from code: a repeat override, and calendar invites.
export const FORBIDDEN_ARGS = ["confirm_repeat", "send_invite"] as const;
