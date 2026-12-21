export const EXECUTION_MODE = "paper";

export function assertPaperOnly(config = {}, env = process.env) {
  const requestedMode = env.NATSU_EXECUTION_MODE || config.executionMode || "paper";
  if (requestedMode !== "paper") throw new Error("Natsu execution is locked to paper mode. Live execution is not implemented.");
  return Object.freeze({ mode: "paper", liveEnabled: false, adapter: "paper-simulator" });
}
