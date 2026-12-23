package com.hearthapp.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * AES-256-GCM with keys that are created in the Android Keystore and can't be
 * read out of it, one per slot. Sealed bytes are the 12-byte IV, then the ciphertext and tag.
 */
class KeystoreVault implements ClientCertStore.Vault {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final String aliasPrefix;

    KeystoreVault(String aliasPrefix) {
        this.aliasPrefix = aliasPrefix;
    }

    @Override
    public byte[] seal(int slot, byte[] plain) throws Exception {
        // The Keystore picks a random IV and refuses one from the caller.
        Cipher cipher = Cipher.getInstance(TRANSFORMATION); // nosemgrep: java.lang.security.audit.crypto.gcm-detection.gcm-detection -- each key encrypts once, with the Keystore's own random IV
        cipher.init(Cipher.ENCRYPT_MODE, createKey(slot));
        byte[] iv = cipher.getIV();
        if (iv.length != IV_BYTES) throw new GeneralSecurityException("Unexpected IV length");
        byte[] ciphertext = cipher.doFinal(plain);
        byte[] sealed = Arrays.copyOf(iv, IV_BYTES + ciphertext.length);
        System.arraycopy(ciphertext, 0, sealed, IV_BYTES, ciphertext.length);
        return sealed;
    }

    @Override
    public byte[] open(int slot, byte[] sealed) throws Exception {
        SecretKey key = (SecretKey) keyStore().getKey(aliasPrefix + slot, null);
        if (key == null) throw new GeneralSecurityException("The Keystore key is missing");
        if (sealed.length <= IV_BYTES) throw new GeneralSecurityException("Sealed data is too short");
        Cipher cipher = Cipher.getInstance(TRANSFORMATION); // nosemgrep: java.lang.security.audit.crypto.gcm-detection.gcm-detection -- decrypts with the IV stored beside the data
        GCMParameterSpec iv = new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES); // nosemgrep: java.lang.security.audit.crypto.gcm-detection.gcm-detection -- decryption only
        cipher.init(Cipher.DECRYPT_MODE, key, iv);
        return cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
    }

    @Override
    public void deleteKey(int slot) throws Exception {
        keyStore().deleteEntry(aliasPrefix + slot);
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        return store;
    }

    private SecretKey createKey(int slot) throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(aliasPrefix + slot,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }
}
