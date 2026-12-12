package com.hearthapp.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** #712: native server URL and client-certificate checks. */
public class ServerUrlRulesTest {

    @Test
    public void acceptsHttpsAndLocalHttp() {
        assertEquals("https://hearth.example.com", ServerUrlRules.validServerUrl("  https://hearth.example.com/ "));
        assertEquals("https://hearth.example.com:8443/app", ServerUrlRules.validServerUrl("https://hearth.example.com:8443/app"));
        assertEquals("http://hearth.local:3000", ServerUrlRules.validServerUrl("http://hearth.local:3000"));
        assertEquals("http://localhost:3000", ServerUrlRules.validServerUrl("http://localhost:3000"));
    }

    @Test
    public void refusesOtherSchemesPlainHttpAndUserInfo() {
        assertNull(ServerUrlRules.validServerUrl(null));
        assertNull(ServerUrlRules.validServerUrl(""));
        assertNull(ServerUrlRules.validServerUrl("javascript:alert(1)"));
        assertNull(ServerUrlRules.validServerUrl("file:///data/data/com.hearthapp.app"));
        assertNull(ServerUrlRules.validServerUrl("http://hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://user:pass@hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://"));
    }

    @Test
    public void certificateGoesOnlyToTheSavedHost() {
        String saved = "https://Hearth.Example.com:8443";
        assertTrue(ServerUrlRules.isSavedServerHost("hearth.example.com", saved));
        assertFalse(ServerUrlRules.isSavedServerHost("tracker.example.net", saved));
        assertFalse(ServerUrlRules.isSavedServerHost("hearth.example.com.evil.example", saved));
        assertFalse(ServerUrlRules.isSavedServerHost("hearth.example.com", null));
        assertFalse(ServerUrlRules.isSavedServerHost(null, saved));
    }

    @Test
    public void onlyBundledPagesCount() {
        String local = "capacitor://localhost";
        assertTrue(ServerUrlRules.isBundledPage("capacitor://localhost/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage("https://hearth.example.com/settings", local));
        assertFalse(ServerUrlRules.isBundledPage("https://localhost/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage(null, local));
    }
}
