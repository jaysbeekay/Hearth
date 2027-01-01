package com.hearthapp.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import androidx.core.app.NotificationCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * #1082: shows a pushed Reminder. The relay sends only ciphertext (data key
 * "hearth"); it is decrypted here with keys that never left the phone.
 *
 * A Reminder's text is shown only when it was sent to the member push was
 * turned on for. Anything else that arrives (unreadable, or another member's)
 * shows a plain notice with nothing of the household's in it.
 */
public class HearthPushService extends FirebaseMessagingService {

    // The channel the server's pages make for the Reminders they schedule
    // (src/lib/nativeReminders.ts), so the phone has one setting for both.
    private static final String CHANNEL_ID = "hearth-reminders";

    @Override
    public void onNewToken(String token) {
        String relay = HearthPushPlugin.relay(this);
        if (relay != null) new PushStore(this).moveTo(PushCrypto.endpoint(relay, token));
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        String ciphertext = message.getData().get("hearth");
        if (ciphertext == null) return;
        PushStore store = new PushStore(this);
        PushStore.Registration registration = store.load();
        // Push is off here: a late push for whoever had it on shows nothing.
        if (registration == null) return;

        String title = "Hearth reminder";
        String body = "Open Hearth to see it.";
        String url = null;
        String tag = "hearth-push";
        try {
            byte[] plain = PushCrypto.decrypt(PushCrypto.fromBase64url(ciphertext), registration.privateKey, registration.publicPoint, registration.auth);
            JSONObject reminder = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            if (registration.userId.equals(reminder.optString("userId")) && !reminder.optString("title").isEmpty()) {
                title = reminder.optString("title");
                body = reminder.optString("body");
                url = reminder.has("url") ? reminder.optString("url") : null;
                tag = reminder.optString("tag", tag);
            }
        } catch (Exception e) {
            // Unreadable: the plain notice. Nothing about it is logged.
        }
        show(title, body, url == null ? null : store.keepTap(url), tag);
    }

    private void show(String title, String body, String ticket, String tag) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Hearth reminders", NotificationManager.IMPORTANCE_HIGH);
        // The same words the page gives this channel (nativeReminders.ts).
        channel.setDescription("Reminders before things come due.");
        manager.createNotificationChannel(channel);

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (ticket != null) open.putExtra(HearthPushPlugin.EXTRA_TAP, ticket);
        // One pending intent per Reminder, so a tap opens the right record,
        // also for two whose tags share a hash code.
        if (android.os.Build.VERSION.SDK_INT >= 29) open.setIdentifier(tag);
        PendingIntent tap = PendingIntent.getActivity(this, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_hearth)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(tap)
            .setAutoCancel(true)
            // The lock screen shows that there is a Reminder, not what it says.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        manager.notify(tag, 0, notification.build());
    }
}
