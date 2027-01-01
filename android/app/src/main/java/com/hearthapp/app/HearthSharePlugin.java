package com.hearthapp.app;

import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * #1112: hands the page the file another app sent to Hearth
 * (ShareReceiverActivity, SharedInbox). Android counterpart of
 * HearthSharePlugin.swift. The app's own pages take it in standalone mode,
 * and the saved server's pages in connected mode (ServerUrlRules.mayCallPlugin).
 */
@CapacitorPlugin(name = "HearthShare")
public class HearthSharePlugin extends Plugin {
    private static WeakReference<HearthSharePlugin> current = new WeakReference<>(null);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private boolean inFront = false;
    private boolean tellOnResume = false;

    @Override
    public void load() {
        current = new WeakReference<>(this);
    }

    /**
     * Tells the open page a file is waiting. With no page open, the next one
     * asks on its own. Main thread only.
     */
    static void fileArrived() {
        HearthSharePlugin plugin = current.get();
        if (plugin != null) plugin.arrived();
    }

    private void arrived() {
        // A server page that may not take the file (see mayTake) can't discard
        // it either, so it is dropped here rather than left on the phone.
        String page = getBridge().getWebView().getUrl();
        if (page != null && !PageMessageHandler.mayTake(getBridge(), page)) {
            executor.execute(() -> SharedInbox.clear(getContext()));
            Toast.makeText(getContext(), "Hearth can't take files on this page. Nothing was added.", Toast.LENGTH_LONG).show();
            return;
        }
        if (inFront) tell();
        else tellOnResume = true;
    }

    private void tell() {
        notifyListeners("sharedFile", new JSObject());
    }

    /**
     * The page hears of the file only once Hearth is back in front, and after
     * every plugin has seen the return: app lock says then whether Hearth
     * locks, and the page mustn't take the file before it knows.
     */
    @Override
    protected void handleOnResume() {
        inFront = true;
        if (!tellOnResume) return;
        tellOnResume = false;
        new Handler(Looper.getMainLooper()).post(this::tell);
    }

    @Override
    protected void handleOnPause() {
        inFront = false;
    }

    @PluginMethod
    public void pending(PluginCall call) {
        executor.execute(() -> {
            try {
                call.resolve(SharedInbox.pending(getContext()));
            } catch (Throwable e) {
                // Out of memory on a large file: left unanswered, the page would wait for good.
                SharedInbox.clear(getContext());
                call.reject("Hearth couldn't read the file that was sent to it. Nothing was added.");
            }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        String id = call.getString("id");
        executor.execute(() -> {
            if (id == null) SharedInbox.clear(getContext());
            else SharedInbox.clear(getContext(), id);
            call.resolve();
        });
    }
}
