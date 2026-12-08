import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import SafeReporter from "../e2e/isolated/safe-reporter.mjs";

test("isolated failure trace keeps checkpoints and locations without private content", () => {
  const directory = mkdtempSync(join(tmpdir(), "gearboxe-safe-reporter-test-"));
  try {
    const reporter = new SafeReporter({ outputDir: directory });
    const caseInfo = {
      id: "tagged-case", title: "safe test", expectedStatus: "passed",
      annotations: [
        { type: "safe-checkpoint", description: "seller draft saved" },
        { type: "private", description: "secret account detail" },
      ],
    };
    reporter.onTestEnd(caseInfo, { status: "passed", duration: 4, errors: [] });
    assert.equal(readdirSync(directory).length, 0);
    reporter.onTestEnd(caseInfo, {
      status: "failed", duration: 12,
      errors: [{ message: "private message body and password", location: { file: "/repo/apps/web/journey.spec.mjs", line: 42 } }],
    });
    const files = readdirSync(directory);
    assert.equal(files.length, 1);
    const raw = readFileSync(join(directory, files[0]), "utf8");
    assert.match(raw, /seller draft saved/);
    assert.match(raw, /journey\.spec\.mjs/);
    assert.doesNotMatch(raw, /secret account detail|private message body|password/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
