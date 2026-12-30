package com.hearthapp.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.security.KeyPair;
import java.security.SecureRandom;

/**
 * Android counterpart of HearthPushPlugin.swift (#1082): true push for the
 * connected app. "Notify this phone" on the server's pages calls register(),
 * and the phone is saved on the server as an ordinary push device: its address
 * is the app's relay plus this phone's FCM token, and its keys are made here.
 * The private key stays on the phone, so neither the relay nor Google can
 * read a Reminder. HearthPushService shows what arrives.
 *
 * Registered only in a build that names a relay and has a Firebase project
 * (see configured()). Without them the pages keep scheduling Reminders on the
 * phone.
 */
@CapacitorPlugin(name = "HearthPush", permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class HearthPushPlugin extends Plugin {

    static final String RELAY_META = "com.cjak.hearth.PUSH_RELAY_URL";
    /** On the intent a tapped push opens the app with: a ticket for the record (PushStore.keepTap). */
    static final String EXTRA_TAP = "hearthPushTap";

    /** The relay this build sends through, or null when it names none. */
    static String relay(Context context) {
        try {
            ApplicationInfo info = context.getPackageManager().getApplicationInfo(context.getPackageName(), PackageManager.GET_META_DATA);
            return info.metaData == null ? null : PushCrypto.validRelay(info.metaData.getString(RELAY_META));
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    /** Whether this build can take push at all: a relay, and google-services.json at build time. */
    static boolean configured(Context context) {
        return relay(context) != null && !FirebaseApp.getApps(context).isEmpty();
    }

    private PushStore store;

    @Override
    public void load() {
        store = new PushStore(getContext());
        // A tap can be what starts the app.
        handleOnNewIntent(getActivity().getIntent());
        // Google can change the token. With auto-init off, asking is how the
        // app hears of it; current() then reports the old address so the
        // server's row can follow.
        String relay = relay(getContext());
        if (relay != null && store.on()) {
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> store.moveTo(PushCrypto.endpoint(relay, token)));
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String ticket = intent == null ? null : intent.getStringExtra(EXTRA_TAP);
        if (ticket == null) return;
        // Once only: the activity keeps its intent across a rotation, and a
        // ticket is spent when it is taken.
        intent.removeExtra(EXTRA_TAP);
        String url = store.takeTap(ticket);
        if (url == null) return;
        JSObject tap = new JSObject();
        tap.put("url", url);
        notifyListeners("reminderTapped", tap, true);
    }

    private boolean notificationsAllowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    @PluginMethod
    public void register(PluginCall call) {
        String userId = call.getString("userId");
        if (userId == null || userId.isEmpty()) {
            call.reject("Missing userId");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "permissionAnswered");
            return;
        }
        registerAllowed(call);
    }

    @PermissionCallback
    private void permissionAnswered(PluginCall call) {
        registerAllowed(call);
    }

    private void registerAllowed(PluginCall call) {
        String relay = relay(getContext());
        if (relay == null) {
            call.reject("This build of the Hearth app has no push relay.");
            return;
        }
        if (!notificationsAllowed()) {
            call.reject("Notifications are off for Hearth. Turn them on in the phone's Settings, then try again.");
            return;
        }
        String userId = call.getString("userId");
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            String token = task.isSuccessful() ? task.getResult() : null;
            if (token == null || token.isEmpty()) {
                call.reject("This phone couldn't register for push notifications. Check its connection, then try again.");
                return;
            }
            try {
                // New keys each time it is turned on, so a member never
                // inherits the keys of whoever had the phone before.
                KeyPair pair = PushCrypto.newKeyPair();
                byte[] point = PushCrypto.point(pair.getPublic());
                byte[] auth = new byte[16];
                new SecureRandom().nextBytes(auth);
                String endpoint = PushCrypto.endpoint(relay, token);
                store.save(endpoint, userId, point, auth, pair.getPrivate());
                call.resolve(state(endpoint, userId, point, auth, null));
            } catch (Exception e) {
                call.reject("The phone couldn't save its push keys.");
            }
        });
    }

    private static JSObject state(String endpoint, String userId, byte[] point, byte[] auth, String previousEndpoint) {
        JSObject keys = new JSObject();
        keys.put("p256dh", PushCrypto.base64url(point));
        keys.put("auth", PushCrypto.base64url(auth));
        JSObject state = new JSObject();
        state.put("endpoint", endpoint);
        state.put("userId", userId);
        state.put("keys", keys);
        if (previousEndpoint != null) state.put("previousEndpoint", previousEndpoint);
        return state;
    }

    @PluginMethod
    public void current(PluginCall call) {
        PushStore.Registration registration = store.load();
        if (registration == null) {
            call.resolve(new JSObject());
            return;
        }
        call.resolve(state(registration.endpoint, registration.userId, registration.publicPoint, registration.auth, registration.previousEndpoint));
    }

    @PluginMethod
    public void unregister(PluginCall call) {
        if (!store.clear()) {
            call.reject("The phone couldn't forget its push keys.");
            return;
        }
        // The keys are gone, so nothing more can be read here. Giving the
        // token back to Google as well is best effort: it needs a connection.
        FirebaseMessaging.getInstance().deleteToken();
        call.resolve();
    }
}
