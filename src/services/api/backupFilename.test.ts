import { describe, expect, it } from "vitest";
import { backupFilename } from "./backupFilename";

describe("backupFilename", () => {
  it("uses the local calendar date for zip and json backup names", () => {
    // January 2 just after midnight in Seoul is still January 1 in UTC.
    const now = Object.assign(new Date("2026-01-01T15:05:00Z"), {
      getFullYear: () => 2026,
      getMonth: () => 0,
      getDate: () => 2,
    });

    expect(now.toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(backupFilename("zip", now)).toBe("wrong-answer-backup-2026-01-02.zip");
    expect(backupFilename("json", now)).toBe("wrong-answer-backup-2026-01-02.json");
  });

  it("formats a date constructed in the local timezone", () => {
    const now = new Date(2026, 0, 2, 12);

    expect(backupFilename("zip", now)).toBe("wrong-answer-backup-2026-01-02.zip");
    expect(backupFilename("json", now)).toBe("wrong-answer-backup-2026-01-02.json");
  });
});
