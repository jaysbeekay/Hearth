// #710 — the one name pattern Hearth gives its backups, so pruning only ever
// touches files Hearth wrote. Local and SFTP destinations are directories an
// admin picks, and they may hold other files.

const BACKUP_FILE_NAME = /^contracts-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.db\.enc$/;

/** e.g. contracts-2026-12-11T15-30-00-000Z.db.enc */
export function backupFileName(at: Date = new Date()): string {
  return `contracts-${at.toISOString().replace(/[:.]/g, "-")}.db.enc`;
}

export function isBackupFileName(name: string): boolean {
  return BACKUP_FILE_NAME.test(name);
}
