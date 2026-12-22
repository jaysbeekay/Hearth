import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ssh2 from "ssh2";
import { getSftpConfig } from "@/lib/appSettings";
import { hostKeyFingerprint, normaliseFingerprint, parseFingerprints, SHA256_FINGERPRINT } from "@/lib/backup/hostKey";

// #710 — SFTP backups accepted any host key, so whoever sat between Hearth
// and the server could take the password and the backups. With a saved
// fingerprint, a different key is refused before logging in.

vi.mock("@/lib/appSettings", () => ({ getSftpConfig: vi.fn() }));
const { uploadToSftp, SftpHostKeyMismatchError } = await import("@/lib/backup/sftp");

const hostKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
}).privateKey;
const parsed = ssh2.utils.parseKey(hostKey);
if (parsed instanceof Error) throw parsed;
const realFingerprint = hostKeyFingerprint(parsed.getPublicSSH());

let server: ssh2.Server;
let port = 0;
let logins = 0;
const uploads: string[] = [];

beforeAll(async () => {
  server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on("authentication", (ctx) => {
      logins += 1;
      if (ctx.method === "password" && ctx.password === "pw") ctx.accept();
      else ctx.reject(["password"]);
    });
    client.on("session", (accept) => {
      accept().on("sftp", (acceptSftp) => {
        const sftp = acceptSftp();
        const { STATUS_CODE } = ssh2.utils.sftp;
        sftp.on("REALPATH", (id, path) => sftp.name(id, [{ filename: path, longname: path, attrs: {} as never }]));
        sftp.on("STAT", (id) => sftp.attrs(id, { mode: 0o40755 } as never));
        sftp.on("LSTAT", (id) => sftp.attrs(id, { mode: 0o40755 } as never));
        sftp.on("MKDIR", (id) => sftp.status(id, STATUS_CODE.OK));
        sftp.on("OPEN", (id, filename) => {
          uploads.push(filename);
          sftp.handle(id, Buffer.from("h"));
        });
        sftp.on("WRITE", (id) => sftp.status(id, STATUS_CODE.OK));
        sftp.on("CLOSE", (id) => sftp.status(id, STATUS_CODE.OK));
      });
    });
    client.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  logins = 0;
  uploads.length = 0;
});

function configure(hostKeyFingerprint: string) {
  vi.mocked(getSftpConfig).mockResolvedValue({
    host: "127.0.0.1",
    port,
    username: "backup",
    password: "pw",
    privateKey: "",
    remotePath: "/backups",
    hostKeyFingerprint,
  });
}

describe("SFTP host key check", () => {
  it("uploads when the server's key matches the saved fingerprint", async () => {
    configure(realFingerprint);
    await uploadToSftp(Buffer.from("backup"), "contracts-x.db.enc");
    expect(uploads).toEqual(["/backups/contracts-x.db.enc"]);
  });

  it("refuses a different key before logging in, and says which key it saw", async () => {
    const other = `SHA256:${"A".repeat(43)}`;
    configure(other);
    const upload = uploadToSftp(Buffer.from("backup"), "contracts-x.db.enc");
    await expect(upload).rejects.toBeInstanceOf(SftpHostKeyMismatchError);
    await expect(upload).rejects.toThrow(realFingerprint);
    expect(logins).toBe(0);
    expect(uploads).toEqual([]);
  });

  it("accepts the fingerprint without its SHA256: prefix or with padding", async () => {
    configure(`${realFingerprint.slice("SHA256:".length)}=`);
    await uploadToSftp(Buffer.from("backup"), "contracts-y.db.enc");
    expect(uploads).toEqual(["/backups/contracts-y.db.enc"]);
  });

  // A server has one key per type and the client picks which it is shown,
  // so all of them can be saved and any one matches (#710 review).
  it("accepts any of several saved fingerprints", async () => {
    configure(`SHA256:${"B".repeat(43)}, ${realFingerprint}\nSHA256:${"C".repeat(43)}`);
    await uploadToSftp(Buffer.from("backup"), "contracts-m.db.enc");
    expect(uploads).toEqual(["/backups/contracts-m.db.enc"]);
  });

  it("refuses to connect at all when the saved value isn't a fingerprint (env var)", async () => {
    configure("MD5:aa:bb:cc");
    const upload = uploadToSftp(Buffer.from("backup"), "contracts-x.db.enc");
    await expect(upload).rejects.toBeInstanceOf(SftpHostKeyMismatchError);
    await expect(upload).rejects.toThrow("isn't a SHA256 fingerprint");
    expect(logins).toBe(0);
    expect(uploads).toEqual([]);
  });

  // #739: a value with no fingerprints in it was treated as unset, so any
  // host key was accepted. Anything but blank fails closed.
  it("refuses to connect when the saved value has separators but no fingerprints", async () => {
    configure(" , ,");
    const upload = uploadToSftp(Buffer.from("backup"), "contracts-y.db.enc");
    await expect(upload).rejects.toBeInstanceOf(SftpHostKeyMismatchError);
    expect(logins).toBe(0);
    expect(uploads).toEqual([]);
  });

  it("still connects with no fingerprint saved", async () => {
    configure("");
    await uploadToSftp(Buffer.from("backup"), "contracts-z.db.enc");
    expect(uploads).toEqual(["/backups/contracts-z.db.enc"]);
  });
});

describe("fingerprint format", () => {
  it("matches what ssh-keygen -lf prints (GitHub's published ed25519 host key)", () => {
    const blob = Buffer.from("AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl", "base64");
    expect(hostKeyFingerprint(blob)).toBe("SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU");
  });

  it("normalises and validates what an admin pastes", () => {
    expect(normaliseFingerprint("  ")).toBe("");
    expect(SHA256_FINGERPRINT.test(normaliseFingerprint(realFingerprint))).toBe(true);
    expect(SHA256_FINGERPRINT.test(normaliseFingerprint("MD5:aa:bb"))).toBe(false);
    expect(SHA256_FINGERPRINT.test(normaliseFingerprint("SHA256:short"))).toBe(false);
  });
});

describe("parseFingerprints", () => {
  it("splits on commas and spaces, normalises each, and reports the rest", () => {
    const fp = `SHA256:${"A".repeat(43)}`;
    expect(parseFingerprints(` ${fp}, sha256:${"B".repeat(43)}=  ${"C".repeat(43)} `)).toEqual({
      fingerprints: [fp, `SHA256:${"B".repeat(43)}`, `SHA256:${"C".repeat(43)}`],
      invalid: [],
    });
    expect(parseFingerprints(`${fp} MD5:aa:bb 256`).invalid).toEqual(["MD5:aa:bb", "256"]);
    expect(parseFingerprints("")).toEqual({ fingerprints: [], invalid: [] });
    expect(parseFingerprints("  \n ")).toEqual({ fingerprints: [], invalid: [] });
  });

  // #739: separators alone aren't "unset", and SHA256 base64 has one "=" of
  // padding at most.
  it("reports a value with no fingerprints, and extra padding, as invalid", () => {
    expect(parseFingerprints(",")).toEqual({ fingerprints: [], invalid: [","] });
    expect(parseFingerprints(" , , ").invalid).toEqual([", ,"]);
    expect(parseFingerprints(`SHA256:${"A".repeat(43)}==`).invalid).toEqual([`SHA256:${"A".repeat(43)}==`]);
    expect(parseFingerprints(`SHA256:${"A".repeat(43)}=`).fingerprints).toEqual([`SHA256:${"A".repeat(43)}`]);
  });
});
