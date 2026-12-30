package com.hearthapp.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPrivateKeySpec;
import java.util.Arrays;
import org.junit.Test;

/**
 * #1082: the phone reads what a Hearth server sends. The message was encrypted
 * by the server's own library (web-push 3.6.7, aes128gcm) to the fixed key
 * here; tests/ios/PushCryptoChecks.swift holds the same one.
 */
public class PushCryptoTest {
    private static final String PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    private static final String PUBLIC = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    private static final String MESSAGE =
        "CaZtt1gdlIu0yyDlKUtlSAAAEABBBBs668CJNmIVwQpafX6uqvnvG_7dp2iyWUf6mN0DfdeGu-hnTt48iziPAWx7XAxOCogrQxmCUXWzYUQO3uzozbO7hE6VROsa0gQ76CWcO8y2xgxjielKrvIbOS0eJooEKXDZ6wQPZR1R_XtKdBz8AnlNVJBVLzrQlCjUYyO8EicJBxTXlMzIQovhyseBcfM5ymNbLGYX82vGG1Y3Yf6AYuYT4M6TtvVmg3GhXGuPqDNFa5ayu3qF5PSa6TTVfa5CrbJs-v8h";
    private static final String REMINDER =
        "{\"title\":\"Car insurance renews in 7 days\",\"body\":\"Renews 6 Jan 2027\",\"url\":\"/contracts/c1\",\"tag\":\"r1\",\"userId\":\"u1\"}";

    private static final byte[] AUTH = new byte[16];
    static {
        for (int i = 0; i < 16; i++) AUTH[i] = (byte) i;
    }

    private static PrivateKey fixedKey() throws GeneralSecurityException {
        AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
        parameters.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec curve = parameters.getParameterSpec(ECParameterSpec.class);
        return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(new BigInteger(1, PushCrypto.fromBase64url(PRIVATE)), curve));
    }

    private static byte[] read(byte[] message) throws GeneralSecurityException {
        return PushCrypto.decrypt(message, fixedKey(), PushCrypto.fromBase64url(PUBLIC), AUTH);
    }

    @Test
    public void decryptsAReminderTheServersLibraryEncrypted() throws Exception {
        assertEquals(REMINDER, new String(read(PushCrypto.fromBase64url(MESSAGE)), StandardCharsets.UTF_8));
    }

    @Test
    public void refusesAnotherKeyAnotherAuthSecretAndAChangedMessage() throws Exception {
        byte[] message = PushCrypto.fromBase64url(MESSAGE);
        KeyPair other = PushCrypto.newKeyPair();
        assertThrows(GeneralSecurityException.class, () -> PushCrypto.decrypt(message, other.getPrivate(), PushCrypto.point(other.getPublic()), AUTH));
        assertThrows(GeneralSecurityException.class, () -> PushCrypto.decrypt(message, fixedKey(), PushCrypto.fromBase64url(PUBLIC), new byte[16]));
        byte[] changed = message.clone();
        changed[changed.length - 20] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> read(changed));
    }

    @Test
    public void refusesAMessageCutShortOrWithAnotherKeyLength() {
        byte[] message = PushCrypto.fromBase64url(MESSAGE);
        for (int length : new int[] { 0, 16, 21, 86, 100 }) {
            assertThrows(GeneralSecurityException.class, () -> read(Arrays.copyOf(message, length)));
        }
        byte[] shortKey = message.clone();
        shortKey[20] = 33;
        assertThrows(GeneralSecurityException.class, () -> read(shortKey));
    }

    @Test
    public void aNewKeyPairRoundTripsThroughWhatIsStored() throws Exception {
        KeyPair pair = PushCrypto.newKeyPair();
        byte[] point = PushCrypto.point(pair.getPublic());
        assertEquals(65, point.length);
        assertEquals(4, point[0]);
        assertEquals(87, PushCrypto.base64url(point).length());
        PrivateKey restored = PushCrypto.privateKey(pair.getPrivate().getEncoded());
        assertArrayEquals(pair.getPrivate().getEncoded(), restored.getEncoded());
        assertArrayEquals(point, PushCrypto.fromBase64url(PushCrypto.base64url(point)));
    }

    @Test
    public void buildsTheEndpointFromTheRelayAndTheToken() {
        assertEquals("https://push.example/push/android/tok:en_1", PushCrypto.endpoint("https://push.example/", "tok:en_1"));
        assertEquals("https://push.example/relay/push/android/t", PushCrypto.endpoint("https://push.example/relay", "t"));
    }

    @Test
    public void takesOnlyAnHttpsRelay() {
        assertEquals("https://push.example", PushCrypto.validRelay(" https://push.example "));
        assertEquals("https://push.example/relay", PushCrypto.validRelay("https://push.example/relay"));
        assertNull(PushCrypto.validRelay(null));
        assertNull(PushCrypto.validRelay(""));
        assertNull(PushCrypto.validRelay("http://push.example"));
        assertNull(PushCrypto.validRelay("https://user@push.example"));
        assertNull(PushCrypto.validRelay("https://push.example/?x=1"));
        assertNull(PushCrypto.validRelay("javascript:alert(1)"));
    }
}
