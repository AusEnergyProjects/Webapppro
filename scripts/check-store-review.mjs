import { execFileSync } from "node:child_process";

execFileSync(process.execPath, [
  "--experimental-strip-types", "--test", "--test-concurrency=4",
  "test/store-review.test.mjs", "test/trade-business-context.test.mjs",
  "test/trade-business-boundaries.test.mjs", "test/trade-native-device-registration.test.mjs",
  "test/trade-field-pin-storage.test.mjs", "test/trade-field-app-access.test.mjs",
  "test/trade-opening-jobs.test.mjs", "test/trade-team-calls-route.test.mjs",
], { cwd: new URL("../", import.meta.url), stdio: "inherit", windowsHide: true });
