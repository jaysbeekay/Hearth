package com.hearthapp.app;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * #1112: the one file last sent to Hearth from another app, kept in the app's
 * own files until a page takes it (HearthSharePlugin). A newer one replaces
 * it. Not the cache, which Android empties when the phone is short of space:
 * that is when saving to the Inbox fails and the file has to wait.
 * The details file is written last, so a copy that was cut short is never
 * handed out. The iOS copy is in HearthSharePlugin.swift.
 */
final class SharedInbox {
    private static final String FOLDER = "shared-inbox";
    private static final String FILE = "file";
    private static final String DETAILS = "details.json";

    private SharedInbox() {}

    private static File folder(Context context) {
        return new File(context.getFilesDir(), FOLDER);
    }

    /** Forgets the file with this id, so a newer one that replaced it stays. */
    static synchronized void clear(Context context, String id) {
        try {
            File details = new File(folder(context), DETAILS);
            if (!details.isFile() || !id.equals(new JSObject(new String(readAll(details), StandardCharsets.UTF_8)).getString("id"))) return;
        } catch (Exception e) {
            // Details that can't be read are no use to anyone.
        }
        clear(context);
    }

    static synchronized void clear(Context context) {
        File folder = folder(context);
        new File(folder, DETAILS).delete();
        new File(folder, FILE).delete();
    }

    /** Copies the file in. A file that can't be kept leaves only the reason. */
    static synchronized void save(Context context, Uri uri, String intentType) {
        clear(context);
        File folder = folder(context);
        JSObject details = new JSObject();
        try {
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("No folder");
            ContentResolver resolver = context.getContentResolver();
            details.put("name", SharedFileRules.displayName(nameOf(resolver, uri)));
            details.put("mimeType", SharedFileRules.mimeType(resolver.getType(uri), intentType));
            if (!copy(resolver, uri, new File(folder, FILE))) {
                details = new JSObject().put("error", SharedFileRules.TOO_LARGE);
            }
        } catch (Exception e) {
            details = new JSObject().put("error", SharedFileRules.UNREADABLE);
        }
        if (details.has("error")) new File(folder, FILE).delete();
        writeDetails(context, details);
    }

    /** For an address Hearth won't read: the page is told, and nothing is kept. */
    static synchronized void refuse(Context context) {
        clear(context);
        writeDetails(context, new JSObject().put("error", SharedFileRules.UNREADABLE));
    }

    private static void writeDetails(Context context, JSObject details) {
        File folder = folder(context);
        details.put("id", UUID.randomUUID().toString());
        try {
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("No folder");
            try (OutputStream out = new FileOutputStream(new File(folder, DETAILS))) {
                out.write(details.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            clear(context);
        }
    }

    /** id with name, mimeType and data (base64), or with error; or nothing. */
    static synchronized JSObject pending(Context context) {
        File folder = folder(context);
        File detailsFile = new File(folder, DETAILS);
        if (!detailsFile.isFile()) return new JSObject();
        try {
            JSObject details = new JSObject(new String(readAll(detailsFile), StandardCharsets.UTF_8));
            if (details.has("error")) return details;
            details.put("data", Base64.encodeToString(readAll(new File(folder, FILE)), Base64.NO_WRAP));
            return details;
        } catch (Exception e) {
            clear(context);
            return new JSObject().put("id", "").put("error", SharedFileRules.UNREADABLE);
        }
    }

    private static String nameOf(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getString(0);
        } catch (Exception e) {
            // Not every sender answers; the last part of the address will do.
        }
        return uri.getLastPathSegment();
    }

    /** False when the file is over the limit; the part copied is left for the caller to delete. */
    private static boolean copy(ContentResolver resolver, Uri uri, File target) throws Exception {
        try (InputStream in = resolver.openInputStream(uri);
                OutputStream out = new FileOutputStream(target)) {
            if (in == null) throw new IllegalStateException("No file");
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > SharedFileRules.MAX_BYTES) return false;
                out.write(buffer, 0, read);
            }
            return true;
        }
    }

    private static byte[] readAll(File file) throws Exception {
        if (file.length() > SharedFileRules.MAX_BYTES) throw new IllegalStateException("Too large");
        byte[] bytes = new byte[(int) file.length()];
        try (FileInputStream in = new FileInputStream(file)) {
            int offset = 0;
            while (offset < bytes.length) {
                int read = in.read(bytes, offset, bytes.length - offset);
                if (read == -1) throw new IllegalStateException("Cut short");
                offset += read;
            }
        }
        return bytes;
    }
}
