// Adversarial suite entrypoint: runs every T-040 catalogue test file offline and exits with the
// runner's status. Runner: node tests/adversarial/run.mjs
import { spawnSync } from "node:child_process";
import { ADVERSARIAL_TEST_FILES } from "./suite.mjs";

const result = spawnSync(process.execPath, ["--test", ...ADVERSARIAL_TEST_FILES], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
