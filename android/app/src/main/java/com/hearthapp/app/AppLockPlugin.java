package com.hearthapp.app;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.function.Consumer;

/**
 * App lock for standalone mode (#841). app.js shows the lock screen and
 * decides when to lock. This keeps the setting, runs the phone's own check and
 * covers the app while it is in the background. The cover stays until app.js
 * calls uncover(), so nothing shows if the page doesn't answer. The iOS copy
 * is AppLockPlugin.swift.
 */
@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {

    private enum CheckResult { PASSED, NO_PASSCODE, CANCELLED, FAILED }

    private static final String ENABLED_KEY = "enabled";
    /** Before Android 13, only FLAG_SECURE keeps the app out of the Recents picture. */
    private static final boolean BLOCKS_SCREENSHOTS = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU;

    // All of this is only touched on the UI thread.
    /** Whether standalone mode, or its lock screen, is showing. */
    private boolean active = false;
    private boolean checking = false;
    private boolean inFront = false;
    private View cover;
    /** elapsedRealtime() counts sleep, and changing the phone's time doesn't move it. */
    private Long leftAt;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("AppLock", Context.MODE_PRIVATE);
    }

    private boolean covers() {
        return active && prefs().getBoolean(ENABLED_KEY, false);
    }

    private boolean hasPasscode() {
        return ((KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE)).isDeviceSecure();
    }

    private void onAppPage(PluginCall call, Runnable action) {
        ServerConfigPlugin.onBundledPage(getBridge(), call, action);
    }

    // ─── Called by app.js ────────────────────────────────────────────────────

    @PluginMethod
    public void getStatus(PluginCall call) {
        onAppPage(call, () -> {
            JSObject status = new JSObject();
            status.put("enabled", prefs().getBoolean(ENABLED_KEY, false));
            status.put("hasPasscode", hasPasscode());
            status.put("blocksScreenshots", BLOCKS_SCREENSHOTS);
            call.resolve(status);
        });
    }

    /**
     * Turning it on or off needs the check. Without a passcode there is nothing
     * to check, so it can then only be turned off.
     */
    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing value");
            return;
        }
        onAppPage(call, () -> runCheck(enabled ? "Turn on app lock" : "Turn off app lock", result -> {
            boolean allowed = result == CheckResult.PASSED || (result == CheckResult.NO_PASSCODE && !enabled);
            if (!allowed || !prefs().edit().putBoolean(ENABLED_KEY, enabled).commit()) {
                call.reject(result == CheckResult.CANCELLED ? "Cancelled" : "Failed");
                return;
            }
            hideFromRecents();
            call.resolve();
        }));
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        onAppPage(call, () -> runCheck("Unlock Hearth", result -> {
            if (result == CheckResult.PASSED || result == CheckResult.NO_PASSCODE) {
                call.resolve(new JSObject().put("result", result == CheckResult.PASSED ? "unlocked" : "noPasscode"));
            } else {
                call.reject(result == CheckResult.CANCELLED ? "Cancelled" : "Failed");
            }
        }));
    }

    @PluginMethod
    public void setActive(PluginCall call) {
        onAppPage(call, () -> {
            active = Boolean.TRUE.equals(call.getBoolean("active"));
            hideFromRecents();
            if (!active) removeCover();
            call.resolve();
        });
    }

    @PluginMethod
    public void uncover(PluginCall call) {
        onAppPage(call, () -> {
            // Already leaving again: keep the cover, and ask again on return.
            if (inFront) removeCover();
            call.resolve();
        });
    }

    // ─── The check ───────────────────────────────────────────────────────────

    /** Fingerprint or face, or the phone's PIN, pattern or password. */
    private void runCheck(String title, Consumer<CheckResult> done) {
        // The prompt never answers if it is opened while the app is leaving.
        if (checking || !inFront) {
            done.accept(CheckResult.FAILED);
            return;
        }
        if (!hasPasscode()) {
            done.accept(CheckResult.NO_PASSCODE);
            return;
        }
        checking = true;
        try {
            // Before Android 11 the phone's PIN is only allowed together with BIOMETRIC_WEAK.
            new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    leftAt = null;
                    finish(CheckResult.PASSED);
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence message) {
                    boolean cancelled = code == BiometricPrompt.ERROR_USER_CANCELED
                            || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                            || code == BiometricPrompt.ERROR_CANCELED;
                    finish(cancelled ? CheckResult.CANCELLED : CheckResult.FAILED);
                }

                private void finish(CheckResult result) {
                    checking = false;
                    done.accept(result);
                    returned();
                }
            }).authenticate(new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL)
                    .setConfirmationRequired(false)
                    .build());
        } catch (RuntimeException e) {
            Logger.error("App lock: the check could not be opened", e);
            checking = false;
            done.accept(CheckResult.FAILED);
        }
    }

    // ─── The cover ───────────────────────────────────────────────────────────

    /** Android takes the Recents picture itself, too early for the cover to be in it. */
    private void hideFromRecents() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getActivity().setRecentsScreenshotEnabled(!covers());
        } else if (covers()) {
            // Also blocks screenshots (BLOCKS_SCREENSHOTS), which Settings says.
            getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    @Override
    protected void handleOnPause() {
        inFront = false;
    }

    @Override
    protected void handleOnStop() {
        if (!covers()) return;
        if (leftAt == null) leftAt = SystemClock.elapsedRealtime();
        if (cover != null) return;
        cover = new View(getActivity());
        cover.setBackgroundColor(ContextCompat.getColor(getActivity(), R.color.appLockCover));
        cover.setClickable(true);
        getActivity().addContentView(cover, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @Override
    protected void handleOnResume() {
        inFront = true;
        returned();
    }

    /** Back in front. Behind a check, this waits for the check to end. */
    private void returned() {
        if (checking || !inFront) return;
        if (leftAt == null) {
            removeCover();
            return;
        }
        notifyListeners("returned", new JSObject().put("awayMs", SystemClock.elapsedRealtime() - leftAt));
    }

    private void removeCover() {
        leftAt = null;
        if (cover == null) return;
        ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
    }
}
