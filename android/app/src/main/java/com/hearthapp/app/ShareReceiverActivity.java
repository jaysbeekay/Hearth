package com.hearthapp.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.core.content.IntentCompat;

/**
 * #1112: takes a file another app shares to Hearth or opens with it, then
 * opens Hearth itself and goes away.
 *
 * MainActivity doesn't take these itself. It is singleTop, so a share would
 * start a second copy of it inside the sending app's task, with a second
 * WebView on the same database. This one has no screen and stays out of
 * Recents, so reopening Hearth later can't deliver the same file again. The
 * sender's permission to read the file ends when this finishes, so the copy
 * is made first.
 */
public class ShareReceiverActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        // Recreated by the system: the file was taken the first time. (If the
        // app was killed part-way through the copy, the file is lost and has
        // to be shared again; a part-copied file is never handed out.)
        if (savedInstanceState != null || intent == null || !SharedFileRules.isShareAction(intent.getAction())) {
            finish();
            return;
        }
        Uri uri = sharedUri(intent);
        String type = intent.getType();
        new Thread(() -> {
            if (uri != null && SharedFileRules.mayRead(uri.getScheme(), uri.getAuthority(), getPackageName())) {
                SharedInbox.save(getApplicationContext(), uri, type);
            } else {
                SharedInbox.refuse(getApplicationContext());
            }
            runOnUiThread(this::openHearth);
        }).start();
    }

    private static Uri sharedUri(Intent intent) {
        try {
            if (Intent.ACTION_SEND.equals(intent.getAction())) {
                return IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            }
            return intent.getData();
        } catch (RuntimeException e) {
            // Extras another app wrote can fail to unpack.
            return null;
        }
    }

    private void openHearth() {
        // The launcher's own intent: brings Hearth forward as it is, or starts it.
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) startActivity(launch);
        HearthSharePlugin.fileArrived();
        finish();
    }
}
