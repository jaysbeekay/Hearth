package com.hearthapp.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** #1112: what Hearth accepts from another app's share. */
public class SharedFileRulesTest {
    private static final String APP = "com.cjak.hearth";

    @Test
    public void takesOnlyShareAndOpenWith() {
        assertTrue(SharedFileRules.isShareAction("android.intent.action.SEND"));
        assertTrue(SharedFileRules.isShareAction("android.intent.action.VIEW"));
        assertFalse(SharedFileRules.isShareAction("android.intent.action.SEND_MULTIPLE"));
        assertFalse(SharedFileRules.isShareAction("android.intent.action.MAIN"));
        assertFalse(SharedFileRules.isShareAction(null));
    }

    @Test
    public void readsAnotherAppsContentAddress() {
        assertTrue(SharedFileRules.mayRead("content", "com.google.android.gm.sapi", APP));
        assertTrue(SharedFileRules.mayRead("content", "0@media", APP));
        // Only a prefix up to a dot is Hearth's own.
        assertTrue(SharedFileRules.mayRead("content", "com.cjak.hearthstone.files", APP));
    }

    @Test
    public void refusesFilePathsAndOtherSchemes() {
        assertFalse(SharedFileRules.mayRead("file", null, APP));
        assertFalse(SharedFileRules.mayRead("file", "", APP));
        assertFalse(SharedFileRules.mayRead("https", "example.com", APP));
        assertFalse(SharedFileRules.mayRead("CONTENT", "media", APP));
        assertFalse(SharedFileRules.mayRead(null, "media", APP));
        assertFalse(SharedFileRules.mayRead("content", null, APP));
        assertFalse(SharedFileRules.mayRead("content", "", APP));
    }

    @Test
    public void refusesHearthsOwnProviders() {
        assertFalse(SharedFileRules.mayRead("content", "com.cjak.hearth", APP));
        assertFalse(SharedFileRules.mayRead("content", "com.cjak.hearth.fileprovider", APP));
        assertFalse(SharedFileRules.mayRead("content", "10@com.cjak.hearth.fileprovider", APP));
    }

    @Test
    public void leavesTheTypeToTheContentsWhenTheSenderNamesNone() {
        assertEquals("application/pdf", SharedFileRules.mimeType("application/pdf", "image/*"));
        assertEquals("image/jpeg", SharedFileRules.mimeType(null, "image/jpeg"));
        assertEquals("", SharedFileRules.mimeType(null, "image/*"));
        assertEquals("", SharedFileRules.mimeType(null, "*/*"));
        assertEquals("", SharedFileRules.mimeType("*/*", "application/pdf"));
        assertEquals("", SharedFileRules.mimeType(null, null));
    }

    @Test
    public void namesTheFileWithoutFolders() {
        assertEquals("warranty.pdf", SharedFileRules.displayName("warranty.pdf"));
        assertEquals("warranty.pdf", SharedFileRules.displayName("/storage/emulated/0/Download/warranty.pdf"));
        assertEquals("passwd", SharedFileRules.displayName("..\\..\\etc\\passwd"));
        assertEquals("Shared file", SharedFileRules.displayName(null));
        assertEquals("Shared file", SharedFileRules.displayName("  "));
        assertEquals("Shared file", SharedFileRules.displayName("folder/"));
        String longName = "a".repeat(300) + ".pdf";
        assertEquals(255, SharedFileRules.displayName(longName).length());
        assertTrue(SharedFileRules.displayName(longName).endsWith(".pdf"));
    }
}
