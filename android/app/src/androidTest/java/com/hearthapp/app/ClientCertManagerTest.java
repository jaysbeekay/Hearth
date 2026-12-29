package com.hearthapp.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * #757: the client certificate against the real Android Keystore. Needs a
 * device or emulator (./gradlew :app:connectedDebugAndroidTest), so CI doesn't run
 * it; ClientCertStoreTest covers the file format and the move in CI.
 */
@RunWith(AndroidJUnit4.class)
public class ClientCertManagerTest {
    // A throwaway EC key, its certificate and its CA's, made for this test only.
    private static final String KEY = "MEECAQAwEwYHKoZIzj0CAQYIKoZIzj0DAQcEJzAlAgEBBCBG2Ii6Ly9XezcSWItUAnE/c1od1855bnvxAx4lYM73ag==";
    private static final String LEAF = "MIIBYjCCAQigAwIBAgIIc8migCMSj+UwCgYIKoZIzj0EAwMwEjEQMA4GA1UEAxMHVGVzdC1DQTAgFw0yNjEyMjMwMDU2MDNa"
            + "GA8yMTI2MTEyOTAwNTYwM1owFjEUMBIGA1UEAxMLVGVzdC1DbGllbnQwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAS0yoqF"
            + "DVVLmFmZOi3O5TyYi/mMJvZaVKhY+9B1WA06LNptv/NZrl3hpie7p7hwa3U7ProZXOJnK4cIbm53EyY3o0IwQDAdBgNVHQ4E"
            + "FgQU2C8tS3phdt0bgjML0/Dwg/+Ku6cwHwYDVR0jBBgwFoAUmQ+j5nRwmj+F2I4nJtRCtKxISq4wCgYIKoZIzj0EAwMDSAAw"
            + "RQIgAxLRR7Wz19wmuk8oxku71PgWfRUrZ5xNziPJ8nLZOMUCIQCHRP7WgfpwjOqFMDZ7STh//2pXKNcdTfdW6+/EqCAsnQ==";
    private static final String CA = "MIIBTjCB9aADAgECAgkAnt0byQqY7hQwCgYIKoZIzj0EAwMwEjEQMA4GA1UEAxMHVGVzdC1DQTAgFw0yNjEyMjMwMDU2MDJa"
            + "GA8yMTI2MTEyOTAwNTYwMlowEjEQMA4GA1UEAxMHVGVzdC1DQTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABNTSH1UZOwIs"
            + "AWdHiBC9z04zLDZAQhRgoaRnYbBmZ2mRQ8VJyy7Ew6kI98jzuBDRUwogRerDASzWll5fmhFZgn+jMjAwMB0GA1UdDgQWBBSZ"
            + "D6PmdHCaP4XYjicm1EK0rEhKrjAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMDA0gAMEUCIQDdzYR1+FQcBW+ENEoAmSIL"
            + "5UNi1wGNpXazxdXm1yqZBQIgZFDAOLJgTlipOqWO8V+6UHvqrMtB0gVn4iGyq2SrHms=";
    private static final char[] OLD_PASSWORD = "hearth-mtls-internal".toCharArray();
    private static final String KEY_ALIAS_PREFIX = "hearth-client-certificate-";

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final String filePassword = UUID.randomUUID().toString();
    private PrivateKey key;
    private Certificate[] chain;
    private byte[] p12;

    @Before
    public void setUp() throws Exception {
        clear();
        key = KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(decode(KEY)));
        CertificateFactory certificates = CertificateFactory.getInstance("X.509");
        chain = new Certificate[] {
                certificates.generateCertificate(new ByteArrayInputStream(decode(LEAF))),
                certificates.generateCertificate(new ByteArrayInputStream(decode(CA)))};
        p12 = pkcs12(filePassword.toCharArray());
    }

    @After
    public void clear() {
        ClientCertManager.deleteCredential(context);
    }

    @Test
    public void importedCertificateIsUsableAndNotReadableWithTheOldPassword() throws Exception {
        assertEquals("Test-Client", ClientCertManager.importPkcs12(context, p12, filePassword));
        assertUsable(ClientCertManager.loadCredential(context));
        assertFalse(new File(context.getFilesDir(), "client.p12").exists());
        assertEquals(1, aliases().size());
        assertNull("the key can't be read out of the Keystore",
                keyStore().getKey(aliases().get(0), null).getEncoded());
    }

    @Test
    public void certificateFromAnEarlierVersionIsMovedAndTheOldCopyDeleted() throws Exception {
        File old = writeOldCopy();
        assertTrue(ClientCertManager.hasCredential(context));
        assertUsable(ClientCertManager.loadCredential(context));
        assertFalse(old.exists());
        assertUsable(ClientCertManager.loadCredential(context));
    }

    @Test
    public void lostKeyMeansImportAgain() throws Exception {
        ClientCertManager.importPkcs12(context, p12, filePassword);
        keyStore().deleteEntry(aliases().get(0));
        assertNull(ClientCertManager.loadCredential(context));
        assertTrue(ClientCertManager.hasCredential(context));

        ClientCertManager.importPkcs12(context, p12, filePassword);
        assertUsable(ClientCertManager.loadCredential(context));
    }

    @Test
    public void importingAgainReplacesTheKey() throws Exception {
        for (int i = 0; i < 3; i++) {
            ClientCertManager.importPkcs12(context, p12, filePassword);
            assertUsable(ClientCertManager.loadCredential(context));
            assertEquals("only the key in use is kept", 1, aliases().size());
        }
    }

    @Test
    public void deleteRemovesTheKeyToo() throws Exception {
        ClientCertManager.importPkcs12(context, p12, filePassword);
        ClientCertManager.deleteCredential(context);
        assertFalse(ClientCertManager.hasCredential(context));
        assertNull(ClientCertManager.loadCredential(context));
        assertTrue(aliases().isEmpty());
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private static List<String> aliases() throws Exception {
        List<String> found = new ArrayList<>();
        for (String alias : Collections.list(keyStore().aliases())) {
            if (alias.startsWith(KEY_ALIAS_PREFIX)) found.add(alias);
        }
        return found;
    }

    private static byte[] decode(String base64) {
        return Base64.decode(base64, Base64.DEFAULT);
    }

    private byte[] pkcs12(char[] password) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        store.load(null, password);
        store.setKeyEntry("client", key, password, chain);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        store.store(out, password);
        return out.toByteArray();
    }

    /** Writes the file as the app did before #757. */
    private File writeOldCopy() throws Exception {
        File file = new File(context.getFilesDir(), "client.p12");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(pkcs12(OLD_PASSWORD));
        }
        return file;
    }

    /** The key signs, and the signature matches the certificate, as TLS needs. */
    private static void assertUsable(ClientCertManager.Credential credential) throws Exception {
        assertNotNull(credential);
        assertEquals(2, credential.chain.length);
        byte[] message = {1, 2, 3};
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(credential.privateKey);
        signer.update(message);
        byte[] signature = signer.sign();
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(credential.chain[0].getPublicKey());
        verifier.update(message);
        assertTrue(verifier.verify(signature));
    }
}
