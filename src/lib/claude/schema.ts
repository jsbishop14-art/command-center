// A small JSON Schema check, covering what the app's reply schemas use. The command line is given the
// same schema, but the app never trusts that: every reply is checked here before any code acts on it
// (ASSISTANT-HANDOFF section 3 item 6). An unsupported keyword throws, so a schema can never look
// stricter than what is really enforced.

export type JsonSchema = {
  type: "object" | "array" | "string" | "integer" | "number" | "boolean" | "null" | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  maxItems?: number;
  enum?: (string | number | null)[];
  maxLength?: number;
  pattern?: string;
};

const KNOWN = new Set([
  "type", "description", "properties", "required", "additionalProperties", "items", "maxItems", "enum", "maxLength", "pattern",
]);

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

// Returns where and how the value breaks the schema, or null when it fits. The text names fields and
// rules only, never the value, because the value may hold someone's message.
export function schemaError(schema: JsonSchema, value: unknown, at = "reply"): string | null {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`Unsupported schema keyword: ${k}`);

  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const t = typeOf(value);
  if (!types.includes(t) && !(t === "integer" && types.includes("number"))) return `${at} is not ${types.join(" or ")}`;
  if (schema.enum && !schema.enum.includes(value as string)) return `${at} is not one of the allowed values`;

  if (typeof value === "string") {
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${at} is too long`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${at} is not in the expected form`;
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at} has too many entries`;
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const e = schemaError(schema.items, value[i], `${at}[${i}]`);
        if (e) return e;
      }
    }
  } else if (t === "object") {
    const o = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const r of schema.required ?? []) if (!Object.hasOwn(o, r)) return `${at}.${r} is missing`;
    for (const k of Object.keys(o)) {
      if (Object.hasOwn(props, k)) {
        const e = schemaError(props[k], o[k], `${at}.${k}`);
        if (e) return e;
      } else if (schema.additionalProperties === false) {
        return `${at} has a field that was not asked for`;
      }
    }
  }
  return null;
}
