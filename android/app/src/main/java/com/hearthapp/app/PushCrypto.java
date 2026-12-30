package com.hearthapp.app;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * #1082: what the phone does with a pushed Reminder. Its server encrypts each
 * one to this phone's keys as Web Push does (RFC 8291, aes128gcm), and the
 * relay and Google pass the ciphertext on without being able to read it.
 * The counterpart of PushCrypto.swift.
 *
 * Plain Java, so PushCryptoTest runs it without a device.
 */
final class PushCrypto {
    private static final int POINT_BYTES = 65;
    private static final int TAG_BYTES = 16;

    private PushCrypto() {}

    static String base64url(byte[] data) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(data);
    }

    static byte[] fromBase64url(String text) {
        return Base64.getUrlDecoder().decode(text);
    }

    /** What the server is told to send to: the relay, the platform and the FCM token. */
    static String endpoint(String relay, String token) {
        String base = relay.endsWith("/") ? relay.substring(0, relay.length() - 1) : relay;
        return base + "/push/android/" + token;
    }

    /** The relay a build names, or null when it names none or one that isn't https. */
    static String validRelay(String value) {
        if (value == null) return null;
        String relay = value.trim();
        return relay.matches("https://[^/\\s?#@]+(/[^\\s?#]*)?") ? relay : null;
    }

    static KeyPair newKeyPair() throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        return generator.generateKeyPair();
    }

    static PrivateKey privateKey(byte[] pkcs8) throws GeneralSecurityException {
        return KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(pkcs8));
    }

    /** A public key as Web Push sends it: 0x04, then X and Y, 32 bytes each. */
    static byte[] point(PublicKey key) {
        ECPoint w = ((ECPublicKey) key).getW();
        byte[] point = new byte[POINT_BYTES];
        point[0] = 4;
        copyRight(w.getAffineX(), point, 1);
        copyRight(w.getAffineY(), point, 33);
        return point;
    }

    private static void copyRight(BigInteger value, byte[] into, int at) {
        byte[] bytes = value.toByteArray();
        int from = Math.max(0, bytes.length - 32);
        int length = bytes.length - from;
        System.arraycopy(bytes, from, into, at + 32 - length, length);
    }

    private static PublicKey publicKey(byte[] point, ECParameterSpec curve) throws GeneralSecurityException {
        if (point.length != POINT_BYTES || point[0] != 4) throw new GeneralSecurityException("Not an uncompressed P-256 point");
        ECPoint w = new ECPoint(new BigInteger(1, Arrays.copyOfRange(point, 1, 33)), new BigInteger(1, Arrays.copyOfRange(point, 33, 65)));
        return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(w, curve));
    }

    private static byte[] hmac(byte[] key, byte[]... parts) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        for (byte[] part : parts) mac.update(part);
        return mac.doFinal();
    }

    /** HKDF (RFC 5869) for up to 32 bytes: one extract and one expand block. */
    private static byte[] hkdf(byte[] salt, byte[] secret, byte[] info, int length) throws GeneralSecurityException {
        byte[] block = hmac(hmac(salt, secret), info, new byte[] { 1 });
        return Arrays.copyOf(block, length);
    }

    private static byte[] ascii(String text) {
        return text.getBytes(StandardCharsets.US_ASCII);
    }

    /**
     * The plaintext of one aes128gcm message (RFC 8188 header, one record).
     * `publicPoint` is this phone's own public key, which the key derivation
     * names. Throws when the message isn't for these keys or was changed.
     */
    static byte[] decrypt(byte[] message, PrivateKey privateKey, byte[] publicPoint, byte[] auth) throws GeneralSecurityException {
        // salt (16), record size (4), key id length (1), then the sender's key.
        int header = 21 + POINT_BYTES;
        if (message.length <= header + TAG_BYTES || (message[20] & 0xff) != POINT_BYTES) throw new GeneralSecurityException("Malformed push");
        byte[] salt = Arrays.copyOfRange(message, 0, 16);
        byte[] senderPoint = Arrays.copyOfRange(message, 21, header);

        ECParameterSpec curve = ((java.security.interfaces.ECKey) privateKey).getParams();
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(privateKey);
        agreement.doPhase(publicKey(senderPoint, curve), true);
        byte[] shared = agreement.generateSecret();

        byte[] keyInfo = new byte[14 + POINT_BYTES * 2];
        System.arraycopy(ascii("WebPush: info\0"), 0, keyInfo, 0, 14);
        System.arraycopy(publicPoint, 0, keyInfo, 14, POINT_BYTES);
        System.arraycopy(senderPoint, 0, keyInfo, 14 + POINT_BYTES, POINT_BYTES);
        byte[] secret = hkdf(auth, shared, keyInfo, 32);
        byte[] key = hkdf(salt, secret, ascii("Content-Encoding: aes128gcm\0"), 16);
        byte[] nonce = hkdf(salt, secret, ascii("Content-Encoding: nonce\0"), 12);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); // nosemgrep: java.lang.security.audit.crypto.gcm-detection.gcm-detection -- decryption only, with the key and nonce Web Push derives per message
        GCMParameterSpec iv = new GCMParameterSpec(TAG_BYTES * 8, nonce); // nosemgrep: java.lang.security.audit.crypto.gcm-detection.gcm-detection -- decryption only
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), iv);
        byte[] plain = cipher.doFinal(message, header, message.length - header);
        // The record ends with a 2 (last record) and then any padding zeros.
        int end = plain.length;
        while (end > 0 && plain[end - 1] == 0) end--;
        if (end == 0 || plain[end - 1] != 2) throw new GeneralSecurityException("Malformed push");
        return Arrays.copyOf(plain, end - 1);
    }
}
