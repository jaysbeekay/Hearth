package com.hearthapp.app;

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
 * HearthSharePlugin.swift. Only the app's own pages may call it
 * (ServerUrlRules.mayCallPlugin).
 */
@CapacitorPlugin(name = "HearthShare")
public class HearthSharePlugin extends Plugin {
    private static WeakReference<HearthSharePlugin> current = new WeakReference<>(null);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        current = new WeakReference<>(this);
    }

    /** Tells the open page a file is waiting. With no page open, the next one asks on its own. */
    static void fileArrived() {
        HearthSharePlugin plugin = current.get();
        if (plugin != null) plugin.notifyListeners("sharedFile", new JSObject());
    }

    @PluginMethod
    public void pending(PluginCall call) {
        executor.execute(() -> call.resolve(SharedInbox.pending(getContext())));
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
