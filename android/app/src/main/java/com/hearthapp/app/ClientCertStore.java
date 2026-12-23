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
 * client.cred is a version byte followed by the sealed private key and chain.
 */
class ClientCertStore {
    interface Vault {
        /** Encrypts, creating the key when there is none or it no longer works. */
        byte[] seal(byte[] plain) throws Exception;

        /** Decrypts. Fails when the key is gone; never creates one. */
        byte[] open(byte[] sealed) throws Exception;

        void deleteKey() throws Exception;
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
        try {
            byte[] sealed = vault.seal(encode(credential));
            try (FileOutputStream out = new FileOutputStream(temp)) {
                out.write(VERSION);
                out.write(sealed);
                out.getFD().sync();
            }
            if (!same(credential, read(temp))) throw new IOException("Saved certificate doesn't match");
            if (!temp.renameTo(file)) throw new IOException("Could not replace the saved certificate");
        } finally {
            temp.delete();
        }
        legacy.delete();
    }

    /**
     * The saved credential, or null when nothing was imported. An old copy is
     * moved to the new format first; if that fails it stays where it is, so
     * the next load tries again.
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
        save(credential);
        return credential;
    }

    void delete() throws Exception {
        file.delete();
        temp.delete();
        legacy.delete();
        vault.deleteKey();
    }

    private ClientCertManager.Credential read(File from) throws Exception {
        try (DataInputStream in = new DataInputStream(new FileInputStream(from))) {
            if (in.readUnsignedByte() != VERSION) throw new IOException("Unknown certificate format");
            byte[] sealed = new byte[(int) from.length() - 1];
            in.readFully(sealed);
            return decode(vault.open(sealed));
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
