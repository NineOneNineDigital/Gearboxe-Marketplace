import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default class SafeReporter {
  constructor({ outputDir }) {
    this.outputDir = outputDir;
    mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  }

  onTestEnd(test, result) {
    if (result.status === test.expectedStatus) return;
    const checkpoints = test.annotations
      .filter(entry => entry.type === "safe-checkpoint")
      .map(entry => entry.description);
    const locations = result.errors
      .map(error => error.location)
      .filter(Boolean)
      .map(location => ({
        file: location.file.split(/[\\/]/).slice(-3).join("/"),
        line: location.line,
      }));
    const record = {
      test: test.title,
      status: result.status,
      expectedStatus: test.expectedStatus,
      durationMs: result.duration,
      checkpoints,
      locations,
    };
    const name = createHash("sha256").update(test.id).digest("hex").slice(0, 16);
    writeFileSync(join(this.outputDir, `${name}.json`), JSON.stringify(record, null, 2), { mode: 0o600 });
  }
}
