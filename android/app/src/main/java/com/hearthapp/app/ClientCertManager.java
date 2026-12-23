package com.hearthapp.app;

import android.content.Context;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Enumeration;

/**
 * Manages the client certificate used for mTLS WebView connections.
 *
 * The user's PKCS12 file is parsed once (with their password), then
 * stored in the app's private files directory, encrypted with a key held in
 * the Android Keystore (#757). ClientCertStore owns the file and the move
 * from the older format; KeystoreVault owns the key.
 *
 * Android equivalent of ios/App/App/ClientCertManager.swift.
 */
public class ClientCertManager {
    private static final String TAG = "ClientCertManager";
    private static final String KEY_ALIAS_PREFIX = "hearth-client-certificate-";

    public static class Credential {
        public final PrivateKey privateKey;
        public final X509Certificate[] chain;

        Credential(PrivateKey key, X509Certificate[] chain) {
            this.privateKey = key;
            this.chain = chain;
        }
    }

    /**
     * Parse a PKCS12 from raw bytes and save its key and chain, replacing any
     * certificate imported before.
     *
     * @return The Common Name extracted from the leaf certificate, or "Certificate"
     *         if no CN attribute is present.
     * @throws Exception if the bytes cannot be parsed or the password is wrong,
     *         or if the certificate can't be saved.
     */
    public static synchronized String importPkcs12(Context context, byte[] p12Bytes, String userPassword)
            throws Exception {
        char[] userPass = userPassword.toCharArray();

        // Parse the user-supplied file
        KeyStore src = KeyStore.getInstance("PKCS12");
        src.load(new ByteArrayInputStream(p12Bytes), userPass);

        // Find the first key entry (may be under any alias)
        PrivateKey key = null;
        Certificate[] chain = null;
        String label = "Certificate";

        Enumeration<String> aliases = src.aliases();
        while (aliases.hasMoreElements()) {
            String alias = aliases.nextElement();
            if (src.isKeyEntry(alias)) {
                key = (PrivateKey) src.getKey(alias, userPass);
                chain = src.getCertificateChain(alias);
                if (chain != null && chain.length > 0) {
                    X509Certificate leaf = (X509Certificate) chain[0];
                    label = extractCN(leaf.getSubjectX500Principal().getName());
                }
                break;
            }
        }

        if (key == null || chain == null) {
            throw new Exception("No private key found in the certificate file");
        }

        try {
            store(context).save(credential(key, chain));
        } catch (Exception e) {
            Log.e(TAG, "Failed to save client credential: " + e.getClass().getSimpleName());
            throw new Exception("Couldn't save the certificate securely on this phone. "
                    + "Check that it has free space, restart it, then import the certificate again.");
        }

        return label;
    }

    /**
     * Load the persisted credential, or null if none has been imported or the
     * saved one can't be used. When this is null and hasCredential() is true,
     * the certificate has to be imported again.
     * Safe to call from any thread — performs synchronous file I/O.
     */
    public static synchronized Credential loadCredential(Context context) {
        try {
            Credential credential = store(context).load();
            if (needsMove(context)) Log.w(TAG, "Could not move the client credential to the Keystore");
            return credential;
        } catch (Exception e) {
            // The class only: a message could carry details of the certificate.
            Log.e(TAG, "Failed to load client credential: " + e.getClass().getSimpleName());
            return null;
        }
    }

    /** Delete the persisted certificate and the keys that protect it. */
    public static synchronized void deleteCredential(Context context) {
        try {
            store(context).delete();
        } catch (Exception e) {
            Log.e(TAG, "Failed to delete the client credential's keys: " + e.getClass().getSimpleName());
        }
    }

    /** Whether a certificate was imported, even if it can no longer be read. */
    public static synchronized boolean hasCredential(Context context) {
        return store(context).exists();
    }

    /**
     * Whether a certificate from an earlier version is still in its old file.
     * After loadCredential(), that means it works but couldn't be moved.
     */
    public static synchronized boolean needsMove(Context context) {
        return store(context).oldCopyRemains();
    }

    static Credential credential(PrivateKey key, Certificate[] certificates) {
        X509Certificate[] chain = new X509Certificate[certificates.length];
        for (int i = 0; i < chain.length; i++) chain[i] = (X509Certificate) certificates[i];
        return new Credential(key, chain);
    }

    private static ClientCertStore store(Context context) {
        return new ClientCertStore(context.getFilesDir(), new KeystoreVault(KEY_ALIAS_PREFIX));
    }

    private static String extractCN(String dn) {
        for (String part : dn.split(",")) {
            String t = part.trim();
            if (t.regionMatches(true, 0, "CN=", 0, 3)) {
                return t.substring(3);
            }
        }
        return dn.isEmpty() ? "Certificate" : dn;
    }
}
