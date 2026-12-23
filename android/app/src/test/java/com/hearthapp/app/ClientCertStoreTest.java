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
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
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
    private static final String PASS = UUID.randomUUID().toString();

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
    public void aCertificateThatCannotBeMovedStillWorksAndIsReported() throws Exception {
        ClientCertManager.Credential old = generate("EC", "256");
        writeLegacy(old);
        vault.failSeal = true;
        assertSame(old, store.load());
        assertTrue(store.oldCopyRemains());
        assertArrayEquals(new String[] {ClientCertStore.LEGACY_FILE}, dir.list());

        vault.failSeal = false;
        assertSame(old, store.load());
        assertFalse(store.oldCopyRemains());
    }

    @Test
    public void theOldCopyStaysUntilTheNewOneHasBeenReadBack() throws Exception {
        ClientCertManager.Credential old = generate("EC", "256");
        writeLegacy(old);
        vault.failOpen = true;
        assertSame(old, store.load());
        assertTrue(store.oldCopyRemains());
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
        vault.loseKeys();
        assertSame(old, store.load());
        assertFalse(legacy().exists());
    }

    @Test
    public void aLostKeyIsReportedUntilTheCertificateIsImportedAgain() throws Exception {
        ClientCertManager.Credential credential = generate("EC", "256");
        store.save(credential);
        vault.loseKeys();
        assertThrows(GeneralSecurityException.class, store::load);
        assertEquals("loading must not create a key", 0, vault.keyCount());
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
    public void anImportThatFailsAfterSealingKeepsTheEarlierCertificate() throws Exception {
        ClientCertManager.Credential earlier = generate("EC", "256");
        ClientCertManager.Credential next = generate("EC", "256");
        store.save(earlier);
        // Twice, so both key slots have been the one in use.
        for (int i = 0; i < 2; i++) {
            vault.failOpen = true;
            assertThrows(GeneralSecurityException.class, () -> store.save(next));
            vault.failOpen = false;
            assertSame(earlier, store.load());
            store.save(earlier);
            assertEquals("only the key in use is kept", 1, vault.keyCount());
        }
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
        assertEquals(0, vault.keyCount());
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
        // nosemgrep: java.lang.security.audit.command-injection-process-builder.command-injection-process-builder -- the JDK's own keytool with this test's arguments, no shell
        Process process = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(log).start();
        assertEquals(new String(Files.readAllBytes(log.toPath()), StandardCharsets.UTF_8), 0, process.waitFor());
    }

    /** Not encryption: a random key id and a checksum stand in for the key and the GCM tag. */
    private static class FakeVault implements ClientCertStore.Vault {
        private final byte[][] keys = new byte[2][];
        boolean failSeal;
        boolean failOpen;

        @Override
        public byte[] seal(int slot, byte[] plain) throws Exception {
            if (failSeal) throw new GeneralSecurityException("seal");
            keys[slot] = UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8);
            byte[] sealed = Arrays.copyOf(tag(keys[slot], plain), 32 + plain.length);
            System.arraycopy(plain, 0, sealed, 32, plain.length);
            return sealed;
        }

        @Override
        public byte[] open(int slot, byte[] sealed) throws Exception {
            if (failOpen || keys[slot] == null) throw new GeneralSecurityException("open");
            byte[] plain = Arrays.copyOfRange(sealed, 32, sealed.length);
            if (!Arrays.equals(tag(keys[slot], plain), Arrays.copyOf(sealed, 32))) {
                throw new GeneralSecurityException("tag");
            }
            return plain;
        }

        @Override
        public void deleteKey(int slot) {
            keys[slot] = null;
        }

        void loseKeys() {
            Arrays.fill(keys, null);
        }

        int keyCount() {
            return (keys[0] == null ? 0 : 1) + (keys[1] == null ? 0 : 1);
        }

        private static byte[] tag(byte[] key, byte[] plain) throws Exception {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(key);
            return digest.digest(plain);
        }
    }
}
