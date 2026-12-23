package com.hearthapp.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Arrays;

/**
 * The client certificate's file, and the move from the format used before
 * #757. Plain Java, so JVM unit tests cover it; encryption is behind Vault,
 * which KeystoreVault implements with the Android Keystore.
 *
 * client.cred is a version byte, the number of the key slot it is sealed with
 * (0 or 1), then the sealed private key and chain. Each save makes a new key in
 * the slot the current file doesn't use, so a save that fails can't harm it,
 * and a broken key never has to be told apart from a passing Keystore error.
 */
class ClientCertStore {
    interface Vault {
        /** Encrypts with a new key, replacing any key in the slot. */
        byte[] seal(int slot, byte[] plain) throws Exception;

        /** Decrypts. Fails when the key is gone; never creates one. */
        byte[] open(int slot, byte[] sealed) throws Exception;

        void deleteKey(int slot) throws Exception;
    }

    static final String FILE = "client.cred";
    static final String LEGACY_FILE = "client.p12";
    // Only for reading a copy saved before #757, once, to move it. Nothing is
    // written with it.
    static final char[] LEGACY_PASS = "hearth-mtls-internal".toCharArray();
    private static final int VERSION = 1;

    private final File file;
    private final File temp;
    private final File legacy;
    private final Vault vault;

    ClientCertStore(File dir, Vault vault) {
        this.file = new File(dir, FILE);
        this.temp = new File(dir, FILE + ".tmp");
        this.legacy = new File(dir, LEGACY_FILE);
        this.vault = vault;
    }

    /** True when a certificate was imported, whether or not it can still be read. */
    boolean exists() {
        return file.exists() || legacy.exists();
    }

    /**
     * Saves a credential in place of any earlier one. The earlier copy is only
     * replaced once the new one has been read back from disk.
     */
    void save(ClientCertManager.Credential credential) throws Exception {
        int slot = freeSlot();
        try {
            byte[] sealed = vault.seal(slot, encode(credential));
            try (FileOutputStream out = new FileOutputStream(temp)) {
                out.write(VERSION);
                out.write(slot);
                out.write(sealed);
                out.getFD().sync();
            }
            if (!same(credential, read(temp))) throw new IOException("Saved certificate doesn't match");
            if (!temp.renameTo(file)) throw new IOException("Could not replace the saved certificate");
        } finally {
            temp.delete();
        }
        legacy.delete();
        try {
            vault.deleteKey(1 - slot);
        } catch (Exception e) {
            // Nothing is sealed with it any more, and the next save replaces it.
        }
    }

    /** The key slot the current file doesn't use. */
    private int freeSlot() throws IOException {
        if (!file.exists()) return 0;
        try (FileInputStream in = new FileInputStream(file)) {
            in.read(); // the version
            return in.read() == 0 ? 1 : 0;
        }
    }

    /** True after a load that couldn't move an old copy to the new format. */
    boolean oldCopyRemains() {
        return legacy.exists();
    }

    /**
     * The saved credential, or null when nothing was imported. An old copy is
     * moved to the new format; if that fails it is still used, and stays
     * where it is so the next load tries again (see oldCopyRemains).
     *
     * @throws Exception when there is a certificate but it can't be used, so
     *         it has to be imported again.
     */
    ClientCertManager.Credential load() throws Exception {
        if (file.exists()) {
            try {
                ClientCertManager.Credential credential = read(file);
                // Still here if the app stopped between saving and deleting.
                legacy.delete();
                return credential;
            } catch (Exception e) {
                if (!legacy.exists()) throw e;
            }
        }
        if (!legacy.exists()) return null;
        ClientCertManager.Credential credential = readLegacy();
        try {
            save(credential);
        } catch (Exception e) {
            // Reported through oldCopyRemains.
        }
        return credential;
    }

    void delete() throws Exception {
        file.delete();
        temp.delete();
        legacy.delete();
        vault.deleteKey(0);
        vault.deleteKey(1);
    }

    private ClientCertManager.Credential read(File from) throws Exception {
        try (DataInputStream in = new DataInputStream(new FileInputStream(from))) {
            if (in.readUnsignedByte() != VERSION) throw new IOException("Unknown certificate format");
            int slot = in.readUnsignedByte();
            byte[] sealed = new byte[(int) from.length() - 2];
            in.readFully(sealed);
            return decode(vault.open(slot, sealed));
        }
    }

    private ClientCertManager.Credential readLegacy() throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(legacy)) {
            store.load(in, LEGACY_PASS);
        }
        PrivateKey key = (PrivateKey) store.getKey("client", LEGACY_PASS);
        Certificate[] chain = store.getCertificateChain("client");
        if (key == null || chain == null) throw new IOException("No private key in the saved certificate");
        return ClientCertManager.credential(key, chain);
    }

    private static byte[] encode(ClientCertManager.Credential credential) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(bytes);
        out.writeUTF(credential.privateKey.getAlgorithm());
        writeBlock(out, credential.privateKey.getEncoded());
        out.writeInt(credential.chain.length);
        for (X509Certificate certificate : credential.chain) writeBlock(out, certificate.getEncoded());
        return bytes.toByteArray();
    }

    private static ClientCertManager.Credential decode(byte[] plain) throws Exception {
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(plain));
        KeyFactory keys = KeyFactory.getInstance(in.readUTF());
        PrivateKey key = keys.generatePrivate(new PKCS8EncodedKeySpec(readBlock(in)));
        CertificateFactory certificates = CertificateFactory.getInstance("X.509");
        Certificate[] chain = new Certificate[in.readInt()];
        for (int i = 0; i < chain.length; i++) {
            chain[i] = certificates.generateCertificate(new ByteArrayInputStream(readBlock(in)));
        }
        return ClientCertManager.credential(key, chain);
    }

    private static void writeBlock(DataOutputStream out, byte[] block) throws IOException {
        out.writeInt(block.length);
        out.write(block);
    }

    private static byte[] readBlock(DataInputStream in) throws IOException {
        byte[] block = new byte[in.readInt()];
        in.readFully(block);
        return block;
    }

    private static boolean same(ClientCertManager.Credential a, ClientCertManager.Credential b) {
        return Arrays.equals(a.privateKey.getEncoded(), b.privateKey.getEncoded())
                && Arrays.equals(a.chain, b.chain);
    }
}
