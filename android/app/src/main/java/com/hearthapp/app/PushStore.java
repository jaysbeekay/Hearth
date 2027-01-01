package com.hearthapp.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.security.PrivateKey;

/**
 * #1082: what the phone keeps while true push is on: where its server sends
 * to, the member it was turned on for, and its Web Push keys. The private key
 * is sealed with a key that can't leave the Android Keystore, and none of
 * this is backed up (allowBackup is off).
 */
final class PushStore {
    private static final String PREFS = "hearth_push";
    private static final int SLOT = 0;
    // One lock for every instance: the plugin and the push service each make
    // their own, and a save re-makes the Keystore key a load is about to use.
    private static final Object LOCK = new Object();

    static final class Registration {
        final String endpoint;
        final String previousEndpoint;
        final String userId;
        final byte[] publicPoint;
        final byte[] auth;
        final PrivateKey privateKey;

        Registration(String endpoint, String previousEndpoint, String userId, byte[] publicPoint, byte[] auth, PrivateKey privateKey) {
            this.endpoint = endpoint;
            this.previousEndpoint = previousEndpoint;
            this.userId = userId;
            this.publicPoint = publicPoint;
            this.auth = auth;
            this.privateKey = privateKey;
        }
    }

    private final Context context;
    private final SharedPreferences prefs;
    private final KeystoreVault vault = new KeystoreVault("hearth_push_");

    PushStore(Context context) {
        this.context = context.getApplicationContext();
        prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String encode(byte[] data) {
        return Base64.encodeToString(data, Base64.NO_WRAP);
    }

    /** Whether push is on, without opening the key. */
    boolean on() {
        return prefs.getString("endpoint", null) != null;
    }

    /** What is registered, or null when push is off or what was kept can't be read. */
    Registration load() {
        synchronized (LOCK) {
            String endpoint = prefs.getString("endpoint", null);
            String userId = prefs.getString("userId", null);
            String sealed = prefs.getString("privateKey", null);
            String point = prefs.getString("publicPoint", null);
            String auth = prefs.getString("auth", null);
            if (endpoint == null || userId == null || sealed == null || point == null || auth == null) return null;
            try {
                PrivateKey key = PushCrypto.privateKey(vault.open(SLOT, Base64.decode(sealed, Base64.NO_WRAP)));
                return new Registration(endpoint, prefs.getString("previousEndpoint", null), userId, Base64.decode(point, Base64.NO_WRAP), Base64.decode(auth, Base64.NO_WRAP), key);
            } catch (Exception e) {
                return null;
            }
        }
    }

    void save(String endpoint, String userId, byte[] publicPoint, byte[] auth, PrivateKey privateKey) throws Exception {
        synchronized (LOCK) {
            String sealed = encode(vault.seal(SLOT, privateKey.getEncoded()));
            boolean saved = prefs.edit()
                .putString("endpoint", endpoint)
                .remove("previousEndpoint")
                .putString("userId", userId)
                .putString("publicPoint", encode(publicPoint))
                .putString("auth", encode(auth))
                .putString("privateKey", sealed)
                .commit();
            if (!saved) throw new java.io.IOException("Couldn't save the push registration");
        }
    }

    /**
     * Google gave the phone a new token: the address moves, and the old one
     * is kept until the server has been told (the page sees it in current()).
     */
    void moveTo(String endpoint) {
        synchronized (LOCK) {
            String current = prefs.getString("endpoint", null);
            if (current == null || current.equals(endpoint)) return;
            prefs.edit()
                .putString("endpoint", endpoint)
                .putString("previousEndpoint", prefs.getString("previousEndpoint", current))
                .apply();
        }
    }

    /**
     * Keeps the record a shown Reminder opens, and answers with a one-time
     * ticket for it. The notification's intent carries only the ticket, so
     * another app can't make Hearth open a page by sending it an intent.
     */
    String keepTap(String url) {
        synchronized (LOCK) {
            SharedPreferences taps = taps();
            // Reminders that were swiped away leave theirs behind.
            if (taps.getAll().size() >= 100) taps.edit().clear().apply();
            String ticket = java.util.UUID.randomUUID().toString();
            taps.edit().putString(ticket, url).apply();
            return ticket;
        }
    }

    /** The record a ticket was kept for, once. Null for a ticket this app didn't make. */
    String takeTap(String ticket) {
        synchronized (LOCK) {
            SharedPreferences taps = taps();
            String url = taps.getString(ticket, null);
            if (url != null) taps.edit().remove(ticket).apply();
            return url;
        }
    }

    private SharedPreferences taps() {
        return context.getSharedPreferences(PREFS + "_taps", Context.MODE_PRIVATE);
    }

    boolean clear() {
        synchronized (LOCK) {
            taps().edit().clear().apply();
            try {
                vault.deleteKey(SLOT);
            } catch (Exception e) {
                // The sealed key goes with the prefs below; an orphaned Keystore key holds nothing.
            }
            return prefs.edit().clear().commit();
        }
    }
}
