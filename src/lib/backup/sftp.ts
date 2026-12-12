import { timingSafeEqual } from "node:crypto";
import SftpClient from "ssh2-sftp-client";
import { getSftpConfig } from "@/lib/appSettings";
import { isBackupFileName } from "@/lib/backup/fileName";
import { hostKeyFingerprint, normaliseFingerprint } from "@/lib/backup/hostKey";

export class SftpHostKeyMismatchError extends Error {}

async function withConnection<T>(fn: (client: SftpClient) => Promise<T>): Promise<T> {
  const cfg = await getSftpConfig();
  const expected = normaliseFingerprint(cfg.hostKeyFingerprint);
  // #710: without a saved fingerprint any host key is accepted, so whoever
  // sits between Hearth and the server could take the password and the
  // backups. With one, a different key is refused before logging in.
  let seen = "";
  const client = new SftpClient();
  try {
    await client.connect({
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      password: cfg.password || undefined,
      privateKey: cfg.privateKey || undefined,
      ...(expected && {
        hostVerifier: (key: Buffer) => {
          seen = hostKeyFingerprint(key);
          const a = Buffer.from(seen);
          const b = Buffer.from(expected);
          return a.length === b.length && timingSafeEqual(a, b);
        },
      }),
    });
    return await fn(client);
  } catch (error) {
    if (expected && seen && seen !== expected) {
      throw new SftpHostKeyMismatchError(
        `The SFTP server's host key is ${seen}, not the saved fingerprint ${expected}. Nothing was sent.`,
      );
    }
    throw error;
  } finally {
    // After a refused connection there is nothing to close, and end()
    // throwing here would hide the reason above.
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
