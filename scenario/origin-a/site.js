// Mounts the browser runtime in index.html for Sovereign Wallet.
// Adapted from the upstream template skills/agentify-website/templates/site.js
// (Apache-2.0, pinned in docs/spec-baseline.md); no irreversible actions exist yet,
// so no confirmation dialog is wired here.
export class AssistantMount {
  static GREETING = "Ask me about what Sovereign Wallet publishes.";

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }
}

if (typeof window !== "undefined") {
  const engine = await AssistantMount.start();
  // Mount the wallet panel and the single-turn timeline inspector beside the assistant and run
  // the mediated turn (plan T-031). The assistant keeps its own mount and behaviour (CON-11).
  const { startOriginA } = await import("./app.js");
  await startOriginA({ engine });
}
