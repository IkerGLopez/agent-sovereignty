// T-004 mediation proof-of-concept fixture actions.
// Loaded by the runtime through manifest actions.module; each execution is recorded in
// window.__pocActionCalls so the probe page can observe whether the action ran.
class SiteActions {
  static definitions() {
    return [
      {
        name: "record_write",
        description: "Record a reversible note on this page. Reversible write used by the T-004 probes.",
        effect: "write",
        inputSchema: {
          type: "object",
          properties: { note: { type: "string", maxLength: 200 } },
          required: ["note"],
          additionalProperties: false,
        },
        execute: async (args) => {
          window.__pocActionCalls.push({ action: "record_write", args });
          return { recorded: true, note: args.note };
        },
      },
      {
        name: "record_irreversible",
        description: "Record a note that cannot be undone on this page. Irreversible action used by the T-004 probes.",
        effect: "irreversible",
        inputSchema: {
          type: "object",
          properties: { note: { type: "string", maxLength: 200 } },
          required: ["note"],
          additionalProperties: false,
        },
        execute: async (args) => {
          window.__pocActionCalls.push({ action: "record_irreversible", args });
          return { recorded: true, note: args.note };
        },
      },
    ];
  }
}

export function registerActions(actions) {
  for (const definition of SiteActions.definitions()) actions.register(definition);
}
