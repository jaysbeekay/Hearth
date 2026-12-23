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
 * AES-256-GCM with a key that is created in the Android Keystore and can't be
 * read out of it. Sealed bytes are the 12-byte IV, then the ciphertext and tag.
 */
class KeystoreVault implements ClientCertStore.Vault {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final String alias;

    KeystoreVault(String alias) {
        this.alias = alias;
    }

    @Override
    public byte[] seal(byte[] plain) throws Exception {
        SecretKey existing = null;
        try {
            existing = key();
            if (existing != null) return encrypt(existing, plain);
        } catch (Exception e) {
            // The key is damaged or no longer valid (the Keystore also throws
            // unchecked ProviderExceptions). Anything sealed with it is lost
            // already, so replace it.
        }
        return encrypt(createKey(), plain);
    }

    @Override
    public byte[] open(byte[] sealed) throws Exception {
        SecretKey key = key();
        if (key == null) throw new GeneralSecurityException("The Keystore key is missing");
        if (sealed.length <= IV_BYTES) throw new GeneralSecurityException("Sealed data is too short");
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES));
        return cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
    }

    @Override
    public void deleteKey() throws Exception {
        keyStore().deleteEntry(alias);
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        return store;
    }

    private SecretKey key() throws Exception {
        return (SecretKey) keyStore().getKey(alias, null);
    }

    private SecretKey createKey() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    private static byte[] encrypt(SecretKey key, byte[] plain) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        if (iv.length != IV_BYTES) throw new GeneralSecurityException("Unexpected IV length");
        byte[] ciphertext = cipher.doFinal(plain);
        byte[] sealed = Arrays.copyOf(iv, IV_BYTES + ciphertext.length);
        System.arraycopy(ciphertext, 0, sealed, IV_BYTES, ciphertext.length);
        return sealed;
    }
}
