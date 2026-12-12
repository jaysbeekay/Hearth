import { timingSafeEqual } from "node:crypto";
import SftpClient from "ssh2-sftp-client";
import { getSftpConfig } from "@/lib/appSettings";
import { isBackupFileName } from "@/lib/backup/fileName";
import { hostKeyFingerprint, parseFingerprints } from "@/lib/backup/hostKey";

export class SftpHostKeyMismatchError extends Error {
  name = "SftpHostKeyMismatchError";
}

const matches = (seen: string, expected: string) => {
  const a = Buffer.from(seen);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

async function withConnection<T>(fn: (client: SftpClient) => Promise<T>): Promise<T> {
  const cfg = await getSftpConfig();
  // #710: without a saved fingerprint any host key is accepted, so whoever
  // sits between Hearth and the server could take the password and the
  // backups. With one, a different key is refused before logging in.
  const { fingerprints: expected, invalid } = parseFingerprints(cfg.hostKeyFingerprint ?? "");
  if (invalid.length > 0) {
    // Only reachable through the env var; the settings form checks the format.
    throw new SftpHostKeyMismatchError(
      `The saved SFTP host key fingerprint "${invalid[0]}" isn't a SHA256 fingerprint. Nothing was sent.`,
    );
  }
  let seen = "";
  const client = new SftpClient();
  try {
    await client.connect({
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      password: cfg.password || undefined,
      privateKey: cfg.privateKey || undefined,
      ...(expected.length > 0 && {
        hostVerifier: (key: Buffer) => {
          seen = hostKeyFingerprint(key);
          return expected.some((fingerprint) => matches(seen, fingerprint));
        },
      }),
    });
    return await fn(client);
  } catch (error) {
    if (expected.length > 0 && seen && !expected.includes(seen)) {
      throw new SftpHostKeyMismatchError(
        `The SFTP server's host key is ${seen}, which isn't a saved fingerprint. Nothing was sent. ` +
          "If the server's key really changed, check it on the server itself before saving it.",
      );
    }
    throw error;
  } finally {
    // An error closing the connection says nothing about whether the work
    // above succeeded, and mustn't replace the reason it failed.
    await client.end().catch(() => {});
  }
}

export async function uploadToSftp(data: Buffer, fileName: string): Promise<void> {
  const cfg = await getSftpConfig();
  await withConnection(async (client) => {
    await client.mkdir(cfg.remotePath, true);
    await client.put(data, `${cfg.remotePath}/${fileName}`);
  });
}

export async function pruneSftp(retentionCount: number): Promise<void> {
  const cfg = await getSftpConfig();
  await withConnection(async (client) => {
    const entries = await client.list(cfg.remotePath);
    const files = entries
      // Only Hearth's own backups: the directory may hold other files.
      .filter((entry) => entry.type === "-" && isBackupFileName(entry.name))
      .sort((a, b) => b.modifyTime - a.modifyTime);

    const toDelete = files.slice(retentionCount);
    for (const file of toDelete) {
      await client.delete(`${cfg.remotePath}/${file.name}`);
    }
  });
}
