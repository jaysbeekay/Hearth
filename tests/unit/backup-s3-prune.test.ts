import { describe, expect, it, vi } from "vitest";
import { backupFileName } from "@/lib/backup/fileName";

// #710 — S3 pruning used to delete every object under backups/ beyond the
// newest N, nested keys included, not just Hearth's backups.

const { deleted, contents } = vi.hoisted(() => ({
  deleted: [] as string[],
  contents: [] as { Key: string; LastModified: Date }[],
}));

vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    constructor(public input: { Key?: string; ContinuationToken?: string }) {}
  }
  class ListObjectsV2Command extends Command {}
  class DeleteObjectCommand extends Command {}
  class PutObjectCommand extends Command {}
  class S3Client {
    async send(command: Command) {
      if (command instanceof ListObjectsV2Command) {
        // Two pages, as S3 returns them past 1,000 keys.
        const start = command.input.ContinuationToken ? 2 : 0;
        const page = start === 0 ? contents.slice(0, 2) : contents.slice(2);
        return start === 0
          ? { Contents: page, IsTruncated: true, NextContinuationToken: "page-2" }
          : { Contents: page, IsTruncated: false };
      }
      if (command instanceof DeleteObjectCommand) deleted.push(command.input.Key!);
      return {};
    }
  }
  return { S3Client, ListObjectsV2Command, DeleteObjectCommand, PutObjectCommand };
});
vi.mock("@/lib/appSettings", () => ({
  getS3Config: vi.fn(async () => ({
    endpoint: "",
    region: "us-east-1",
    forcePathStyle: false,
    accessKeyId: "a",
    secretAccessKey: "s",
    bucket: "b",
  })),
}));

const { pruneS3 } = await import("@/lib/backup/s3");

describe("pruneS3", () => {
  it("deletes only Hearth backups beyond the retention count", async () => {
    const backup = (day: string) => `backups/${backupFileName(new Date(`2026-12-${day}T03:00:00.000Z`))}`;
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    contents.push(
      { Key: "backups/someone-elses-archive.tar", LastModified: at(1) },
      { Key: backup("01"), LastModified: at(1) },
      { Key: `backups/nested/${backupFileName(new Date("2026-11-01T00:00:00.000Z"))}`, LastModified: at(1) },
      { Key: backup("02"), LastModified: at(2) },
      { Key: backup("03"), LastModified: at(3) },
    );

    await pruneS3(2);

    expect(deleted).toEqual([backup("01")]);
  });
});
