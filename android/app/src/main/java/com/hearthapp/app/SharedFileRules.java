package com.hearthapp.app;

import java.util.Arrays;
import java.util.List;

/**
 * #1112: what Hearth accepts when another app shares a file to it or opens
 * one with it. Kept free of Android types so it can be unit tested. The
 * types are the ones the app's own file picker takes (ALLOWED_MIME_TYPES in
 * ios-shell/www/app.js) and must match the intent filters in
 * AndroidManifest.xml; the size is MAX_UPLOAD_BYTES there.
 */
final class SharedFileRules {
    static final long MAX_BYTES = 15L * 1024 * 1024;
    static final String TOO_LARGE = "too-large";
    static final String UNREADABLE = "unreadable";

    private static final List<String> ACTIONS = Arrays.asList("android.intent.action.SEND", "android.intent.action.VIEW");
    private static final String DEFAULT_NAME = "Shared file";
    private static final int MAX_NAME_LENGTH = 255;

    private SharedFileRules() {}

    static boolean isShareAction(String action) {
        return action != null && ACTIONS.contains(action);
    }

    /**
     * Whether Hearth will read the address another app handed it. Only a
     * content address, which the sender has to grant: a file path would be
     * read with Hearth's own rights. Never one of Hearth's own providers,
     * which would let another app have Hearth import, and in connected mode
     * upload, a file of its own.
     */
    static boolean mayRead(String scheme, String authority, String packageName) {
        if (!"content".equals(scheme) || authority == null || authority.isEmpty() || packageName == null) return false;
        // An address may carry a user id in front: "10@authority".
        String provider = authority.substring(authority.lastIndexOf('@') + 1);
        return !provider.equals(packageName) && !provider.startsWith(packageName + ".");
    }

    /**
     * The type to hand the page: the provider's, else the sender's. A
     * pattern such as image/* (which the manifest's filters also match)
     * names no type, so the page goes by the file's contents instead.
     */
    static String mimeType(String resolved, String intentType) {
        String type = resolved != null ? resolved : intentType;
        return type == null || type.contains("*") ? "" : type;
    }

    /** The sender's name for the file, without any folders, or a stand-in. */
    static String displayName(String raw) {
        if (raw == null) return DEFAULT_NAME;
        String name = raw.substring(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1).trim();
        if (name.isEmpty()) return DEFAULT_NAME;
        return name.length() > MAX_NAME_LENGTH ? name.substring(name.length() - MAX_NAME_LENGTH) : name;
    }
}
