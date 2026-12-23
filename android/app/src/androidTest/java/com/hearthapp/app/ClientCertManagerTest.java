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
import java.io.File;
import java.io.FileOutputStream;
import java.security.KeyStore;
import java.security.Signature;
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
    // A throwaway EC certificate and its throwaway CA, made for this test only.
    private static final String P12_PASSWORD = "test-only";
    private static final String P12 = "MIIFGAIBAzCCBNEGCSqGSIb3DQEHAaCCBMIEggS+MIIEujCB3wYJKoZIhvcNAQcBoIHRBIHOMIHLMIHIBgsqhkiG9w0BDAoB"
            + "AqB3MHUwKQYKKoZIhvcNAQwBAzAbBBQmGRlgIpQJQfAvx6mh4elzJu/nFwIDAMNQBEinmOKbKrqmtJW+V2fihavSvZWMu+gy"
            + "Cry8fNGMr/6qZFvlMUgteGFT7of+pgA9W3wR55rQSE4L5g8ZxXcIddxquDlPo07toAgxQDAbBgkqhkiG9w0BCRQxDh4MAGMA"
            + "bABpAGUAbgB0MCEGCSqGSIb3DQEJFTEUBBJUaW1lIDE3OTc5ODczNjM4MTEwggPUBgkqhkiG9w0BBwagggPFMIIDwQIBADCC"
            + "A7oGCSqGSIb3DQEHATApBgoqhkiG9w0BDAEGMBsEFHgrLsocJnojVgfogZ2M8tVhUfggAgMAw1CAggOA1PY8sNjQ4Bx1xBn+"
            + "K8l7NYSI4VgpA23sq09J/0QS6TjqSOkmvk7scgUrbrB8ZQSNQDTd6+paupce2UyHSkJSTQ5HJZPXVvPvKl2xSCJW6VkMy9Rc"
            + "fVutlOJzvCiMCzzATOqTpNF+yF/c5nNy0afaUslISqNib7oQ5YKhvuZ662b/NjSw4FdwlTceZWY1VrP1I4c3g2NQjnWlG82c"
            + "FtuUyKpS05SMiIgZEKaoWC8w+AXMRZJJ+RQamOcoG8nNoe1TmnPqfylrAMymW2qCghsJ5Xp7TXzpV7yPZqlBUNy7I9Fcp0IS"
            + "eomzKsHrms2cZH+vPtRXDeQxpxV/c3LV4sickGlVwBdqo0MQTGaPCYstUesyTuMiMYWJ079Wuz8BNpMECBQSn58C8DyOiVZ4"
            + "VpoIMEknTlv8mbdIg2U/tzOOycIJJvsXFf7F4+Ps1bnBNpdpHPSXCvh6Z/YgHjM/ZF/8IhrzzauFIiD4YhO9pbbn0SHaDBWf"
            + "EuFO54I1JrU5gw0d8ysMwsL2AoAeywmi1XKKd8ntwO+1RRxLwBaNDoD4wmb1r8HW6zyym3TkyJYRAWEUE19+Eps4vOeK3gLe"
            + "8DY4TgfOE71kKBe9W/OuftxoiRwVCqlbYXa3/1rX/YC9OE+RB7SWqmKmZcsF74OGe/d/F0Z1hgSEf10w6LFMwJHBQEF2u2UJ"
            + "3r2davJSDA2WuYEn+1InXQa49q0U5qKaf8XHAmLmxQUy+tbkLpAOY/1231zz8h2fSAMugD8qkuPLvTvVpQiKcklTfSc4uPiQ"
            + "Joezehjy/dF6+vpWMYQdEclDm2bcxeHkIzvGiYLI+Hofqv6/dpSkw9c1WvSl+5aAHHvUHsPLDcuDx/yjcK2zby+a7qxwcaPQ"
            + "IYCUQf/bGn0Eo9l2GV0nk5FMWE7KXWTVrpYrJkQ46yw6wwcKznAFSQsWcrH1If+IxInHSOBV8YBVB6/YbmOJAeG/joPktIUB"
            + "AvfZ2Hj0IeUonUEZLTpz0ko4CMqWgQgupTYE00WMfl0Gup0k+aE930FwosTRs9DzgMqddew5xS5p9UdPDvtV0/qwto0qkrne"
            + "7WUl5lO80nvOwVUuEMn+SZeZeiG5oBUhF+F9In5LRtPQfoFl1rKQeTApo9memzL0H2+u5IqS7GL0Z6nUc+Ev2fObW3ccBPkl"
            + "v2VMS2mEbK74gQUiKKQF0A4vZgQwPjAhMAkGBSsOAwIaBQAEFMOaI0lH+MjDxhXpuhkyt4DbA2EQBBR0dfiBR2YKgNUK6NLQ"
            + "Bs7PefRk7AIDAYag";
    private static final char[] OLD_PASSWORD = "hearth-mtls-internal".toCharArray();
    private static final String KEY_ALIAS = "hearth-client-certificate";

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final byte[] p12 = Base64.decode(P12, Base64.DEFAULT);

    @Before
    @After
    public void clear() {
        ClientCertManager.deleteCredential(context);
    }

    @Test
    public void importedCertificateIsUsableAndNotReadableWithTheOldPassword() throws Exception {
        assertEquals("Test-Client", ClientCertManager.importPkcs12(context, p12, P12_PASSWORD));
        assertUsable(ClientCertManager.loadCredential(context));
        assertFalse(new File(context.getFilesDir(), "client.p12").exists());
        assertNull("the key can't be read out of the Keystore", keyStore().getKey(KEY_ALIAS, null).getEncoded());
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
        ClientCertManager.importPkcs12(context, p12, P12_PASSWORD);
        keyStore().deleteEntry(KEY_ALIAS);
        assertNull(ClientCertManager.loadCredential(context));
        assertTrue(ClientCertManager.hasCredential(context));

        ClientCertManager.importPkcs12(context, p12, P12_PASSWORD);
        assertUsable(ClientCertManager.loadCredential(context));
    }

    @Test
    public void deleteRemovesTheKeyToo() throws Exception {
        ClientCertManager.importPkcs12(context, p12, P12_PASSWORD);
        ClientCertManager.deleteCredential(context);
        assertFalse(ClientCertManager.hasCredential(context));
        assertNull(ClientCertManager.loadCredential(context));
        assertFalse(keyStore().containsAlias(KEY_ALIAS));
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    /** Writes the file as the app did before #757. */
    private File writeOldCopy() throws Exception {
        KeyStore source = KeyStore.getInstance("PKCS12");
        source.load(new ByteArrayInputStream(p12), P12_PASSWORD.toCharArray());
        KeyStore old = KeyStore.getInstance("PKCS12");
        old.load(null, OLD_PASSWORD);
        old.setKeyEntry("client", source.getKey("client", P12_PASSWORD.toCharArray()), OLD_PASSWORD,
                source.getCertificateChain("client"));
        File file = new File(context.getFilesDir(), "client.p12");
        try (FileOutputStream out = new FileOutputStream(file)) {
            old.store(out, OLD_PASSWORD);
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
