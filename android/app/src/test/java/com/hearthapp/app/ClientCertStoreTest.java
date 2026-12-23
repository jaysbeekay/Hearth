package com.hearthapp.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * #757: how the client certificate is saved, and moved from the old format.
 * The vault here is a stand-in; ClientCertManagerTest (androidTest) covers the
 * real Android Keystore. Certificates are generated with the JDK's keytool.
 */
public class ClientCertStoreTest {
    private static final String PASS = "test-only";

    @Rule public TemporaryFolder work = new TemporaryFolder();
    private File dir;
    private final FakeVault vault = new FakeVault();
    private ClientCertStore store;

    @Before
    public void setUp() throws Exception {
        dir = work.newFolder("files");
        store = new ClientCertStore(dir, vault);
    }

    @Test
    public void nothingImportedIsNotAFailure() throws Exception {
        assertNull(store.load());
        assertFalse(store.exists());
    }

    @Test
    public void savesAndLoadsAnRsaCertificate() throws Exception {
        ClientCertManager.Credential saved = generate("RSA", "2048");
        store.save(saved);
        assertSame(saved, new ClientCertStore(dir, vault).load());
        assertTrue(store.exists());
    }

    @Test
    public void savesAndLoadsAnEcCertificateWithItsChain() throws Exception {
        ClientCertManager.Credential saved = generateChain();
        assertEquals(2, saved.chain.length);
        store.save(saved);
        assertSame(saved, store.load());
    }

    @Test
    public void movesAnOldCopyAndDeletesIt() throws Exception {
        ClientCertManager.Credential old = generateChain();
        writeLegacy(old);
        assertTrue(store.exists());
        assertSame(old, store.load());
        assertArrayEquals(new String[] {ClientCertStore.FILE}, dir.list());
        assertSame(old, store.load());
    }

    @Test
    public void aFailedMoveIsReportedAndKeepsTheOldCopy() throws Exception {
        ClientCertManager.Credential old = generate("EC", "256");
        writeLegacy(old);
        vault.failSeal = true;
        assertThrows(GeneralSecurityException.class, store::load);
        assertTrue(store.exists());
        assertArrayEquals(new String[] {ClientCertStore.LEGACY_FILE}, dir.list());

        vault.failSeal = false;
        assertSame(old, store.load());
        assertFalse(legacy().exists());
    }

    @Test
    public void theOldCopyStaysUntilTheNewOneHasBeenReadBack() throws Exception {
        writeLegacy(generate("EC", "256"));
        vault.failOpen = true;
        assertThrows(GeneralSecurityException.class, store::load);
        assertArrayEquals(new String[] {ClientCertStore.LEGACY_FILE}, dir.list());
    }

    @Test
    public void anUnreadableOldCopyIsReported() throws Exception {
        write(legacy(), "not a certificate".getBytes(StandardCharsets.UTF_8));
        assertThrows(IOException.class, store::load);
        assertTrue(store.exists());
    }

    @Test
    public void finishesAMoveThatStoppedBeforeTheOldCopyWasDeleted() throws Exception {
        ClientCertManager.Credential newer = generate("EC", "256");
        store.save(newer);
        writeLegacy(generate("EC", "256"));
        assertSame(newer, store.load());
        assertFalse(legacy().exists());
    }

    @Test
    public void finishesAMoveThatStoppedWhileWriting() throws Exception {
        ClientCertManager.Credential old = generate("EC", "256");
        writeLegacy(old);
        write(new File(dir, ClientCertStore.FILE + ".tmp"), new byte[] {1, 2, 3});
        assertSame(old, store.load());
        assertArrayEquals(new String[] {ClientCertStore.FILE}, dir.list());
    }

    @Test
    public void fallsBackToAnOldCopyWhenTheNewOneLostItsKey() throws Exception {
        store.save(generate("EC", "256"));
        ClientCertManager.Credential old = generate("EC", "256");
        writeLegacy(old);
        vault.key = null;
        assertSame(old, store.load());
        assertFalse(legacy().exists());
    }

    @Test
    public void aLostKeyIsReportedUntilTheCertificateIsImportedAgain() throws Exception {
        ClientCertManager.Credential credential = generate("EC", "256");
        store.save(credential);
        vault.key = null;
        assertThrows(GeneralSecurityException.class, store::load);
        assertNull("loading must not create a key", vault.key);
        assertTrue(store.exists());

        store.save(credential);
        assertSame(credential, store.load());
    }

    @Test
    public void refusesAChangedFile() throws Exception {
        store.save(generate("EC", "256"));
        File file = new File(dir, ClientCertStore.FILE);
        byte[] bytes = Files.readAllBytes(file.toPath());
        bytes[bytes.length - 1] ^= 1;
        write(file, bytes);
        assertThrows(GeneralSecurityException.class, store::load);
        bytes[0] = 9;
        write(file, bytes);
        assertThrows(IOException.class, store::load);
        write(file, new byte[0]);
        assertThrows(IOException.class, store::load);
    }

    @Test
    public void aFailedImportKeepsTheEarlierCertificate() throws Exception {
        ClientCertManager.Credential earlier = generate("EC", "256");
        store.save(earlier);
        vault.failSeal = true;
        ClientCertManager.Credential next = generate("EC", "256");
        assertThrows(GeneralSecurityException.class, () -> store.save(next));
        assertSame(earlier, store.load());
    }

    @Test
    public void aNewImportReplacesAnOldCopy() throws Exception {
        writeLegacy(generate("EC", "256"));
        ClientCertManager.Credential next = generate("EC", "256");
        store.save(next);
        assertArrayEquals(new String[] {ClientCertStore.FILE}, dir.list());
        assertSame(next, store.load());
    }

    @Test
    public void deleteRemovesEveryCopyAndTheKey() throws Exception {
        store.save(generate("EC", "256"));
        writeLegacy(generate("EC", "256"));
        store.delete();
        assertEquals(0, dir.list().length);
        assertNull(vault.key);
        assertNull(store.load());
    }

    private File legacy() {
        return new File(dir, ClientCertStore.LEGACY_FILE);
    }

    /** Writes the file as the app did before #757. */
    private void writeLegacy(ClientCertManager.Credential credential) throws Exception {
        KeyStore keys = KeyStore.getInstance("PKCS12");
        keys.load(null, ClientCertStore.LEGACY_PASS);
        keys.setKeyEntry("client", credential.privateKey, ClientCertStore.LEGACY_PASS, credential.chain);
        try (FileOutputStream out = new FileOutputStream(legacy())) {
            keys.store(out, ClientCertStore.LEGACY_PASS);
        }
    }

    private static void write(File file, byte[] bytes) throws IOException {
        Files.write(file.toPath(), bytes);
    }

    private static void assertSame(ClientCertManager.Credential expected, ClientCertManager.Credential actual) {
        assertNotNull(actual);
        assertArrayEquals(expected.privateKey.getEncoded(), actual.privateKey.getEncoded());
        assertArrayEquals(expected.chain, actual.chain);
    }

    private ClientCertManager.Credential generate(String algorithm, String size) throws Exception {
        File file = new File(work.newFolder(), "generated.p12");
        keytool(file, "-genkeypair", "-alias", "client", "-dname", "CN=Test", "-keyalg", algorithm, "-keysize", size);
        return read(file);
    }

    private ClientCertManager.Credential generateChain() throws Exception {
        File folder = work.newFolder();
        File file = new File(folder, "generated.p12");
        String request = new File(folder, "request").getPath();
        String issued = new File(folder, "issued").getPath();
        keytool(file, "-genkeypair", "-alias", "ca", "-dname", "CN=Test CA", "-keyalg", "RSA", "-ext", "bc:c");
        keytool(file, "-genkeypair", "-alias", "client", "-dname", "CN=Test", "-keyalg", "EC");
        keytool(file, "-certreq", "-alias", "client", "-file", request);
        keytool(file, "-gencert", "-alias", "ca", "-infile", request, "-outfile", issued);
        keytool(file, "-importcert", "-noprompt", "-alias", "client", "-file", issued);
        return read(file);
    }

    private static ClientCertManager.Credential read(File file) throws Exception {
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(file)) {
            keys.load(in, PASS.toCharArray());
        }
        PrivateKey key = (PrivateKey) keys.getKey("client", PASS.toCharArray());
        return ClientCertManager.credential(key, keys.getCertificateChain("client"));
    }

    private void keytool(File file, String... args) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(new File(System.getProperty("java.home"), "bin/keytool").getPath());
        command.addAll(Arrays.asList(args));
        command.addAll(Arrays.asList("-keystore", file.getPath(), "-storetype", "PKCS12", "-storepass", PASS));
        File log = work.newFile();
        Process process = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(log).start();
        assertEquals(new String(Files.readAllBytes(log.toPath()), StandardCharsets.UTF_8), 0, process.waitFor());
    }

    private static class FakeVault implements ClientCertStore.Vault {
        SecretKey key;
        boolean failSeal;
        boolean failOpen;

        @Override
        public byte[] seal(byte[] plain) throws Exception {
            if (failSeal) throw new GeneralSecurityException("seal");
            if (key == null) key = KeyGenerator.getInstance("AES").generateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] ciphertext = cipher.doFinal(plain);
            byte[] sealed = Arrays.copyOf(cipher.getIV(), 12 + ciphertext.length);
            System.arraycopy(ciphertext, 0, sealed, 12, ciphertext.length);
            return sealed;
        }

        @Override
        public byte[] open(byte[] sealed) throws Exception {
            if (failOpen || key == null || sealed.length <= 12) throw new GeneralSecurityException("open");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, sealed, 0, 12));
            return cipher.doFinal(sealed, 12, sealed.length - 12);
        }

        @Override
        public void deleteKey() {
            key = null;
        }
    }
}
