package com.hearthapp.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/** #712: native server URL and client-certificate checks. */
public class ServerUrlRulesTest {

    @Test
    public void acceptsHttpsAndLocalHttp() {
        assertEquals("https://hearth.example.com", ServerUrlRules.validServerUrl("  https://hearth.example.com/ "));
        assertEquals("https://hearth.example.com:8443/app", ServerUrlRules.validServerUrl("https://hearth.example.com:8443/app"));
        assertEquals("http://hearth.local:3000", ServerUrlRules.validServerUrl("http://hearth.local:3000"));
        assertEquals("http://localhost:3000", ServerUrlRules.validServerUrl("http://localhost:3000"));
        assertEquals("http://[::1]:3000", ServerUrlRules.validServerUrl("http://[::1]:3000"));
        // Hosts java.net.URI won't parse but MainActivity's java.net.URL does.
        assertEquals("https://my_host.example.com", ServerUrlRules.validServerUrl("https://my_host.example.com"));
    }

    @Test
    public void refusesOtherSchemesPlainHttpAndUserInfo() {
        assertNull(ServerUrlRules.validServerUrl(null));
        assertNull(ServerUrlRules.validServerUrl(""));
        assertNull(ServerUrlRules.validServerUrl("javascript:alert(1)"));
        assertNull(ServerUrlRules.validServerUrl("file:///data/data/com.cjak.hearth"));
        assertNull(ServerUrlRules.validServerUrl("http://hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://user:pass@hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("hearth.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://"));
    }

    @Test
    public void refusesMalformedHosts() {
        // #733: java.net.URL parses all of these.
        assertNull(ServerUrlRules.validServerUrl("https://exa mple.com"));
        assertNull(ServerUrlRules.validServerUrl("https://a..b"));
        assertNull(ServerUrlRules.validServerUrl("https://.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://-a.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://a-.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://a%20b.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://a!b.example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://" + "a".repeat(64) + ".example.com"));
        assertNull(ServerUrlRules.validServerUrl("https://[not-ipv6]"));
        assertNull(ServerUrlRules.validServerUrl("https://[:]"));
        assertNull(ServerUrlRules.validServerUrl("https://[1:2:3:4:5:6:7:8:9]"));
        assertNull(ServerUrlRules.validServerUrl("https://[fd00:::1]"));
    }

    @Test
    public void acceptsUnusualButValidHosts() {
        assertEquals("https://" + "a".repeat(63) + ".example.com",
                ServerUrlRules.validServerUrl("https://" + "a".repeat(63) + ".example.com"));
        assertEquals("https://b\u00fccher.example", ServerUrlRules.validServerUrl("https://b\u00fccher.example"));
        assertEquals("https://xn--bcher-kva.example", ServerUrlRules.validServerUrl("https://xn--bcher-kva.example"));
        assertEquals("https://192.168.1.20:3000", ServerUrlRules.validServerUrl("https://192.168.1.20:3000"));
        assertEquals("https://hearth.example.com.", ServerUrlRules.validServerUrl("https://hearth.example.com."));
        assertEquals("https://[fd00::1]", ServerUrlRules.validServerUrl("https://[fd00::1]"));
        assertEquals("http://[::1]", ServerUrlRules.validServerUrl("http://[::1]"));
        assertEquals("https://[::ffff:192.168.0.1]", ServerUrlRules.validServerUrl("https://[::ffff:192.168.0.1]"));
    }

    @Test
    public void certificateGoesOnlyToTheSavedServer() {
        String saved = "https://Hearth.Example.com:8443";
        assertTrue(ServerUrlRules.isSavedServer("hearth.example.com", 8443, saved));
        assertTrue(ServerUrlRules.isSavedServer("hearth.example.com.", -1, saved));
        assertFalse(ServerUrlRules.isSavedServer("hearth.example.com", 443, saved));
        assertFalse(ServerUrlRules.isSavedServer("tracker.example.net", 8443, saved));
        assertFalse(ServerUrlRules.isSavedServer("hearth.example.com.evil.example", 8443, saved));
        assertFalse(ServerUrlRules.isSavedServer("hearth.example.com", 8443, null));
        assertFalse(ServerUrlRules.isSavedServer(null, 8443, saved));
        assertTrue(ServerUrlRules.isSavedServer("hearth.example.com", 443, "https://hearth.example.com"));
        assertTrue(ServerUrlRules.isSavedServer("fd00::1", 443, "https://[fd00::1]"));
    }

    @Test
    public void spotsAChangeOfServer() {
        assertFalse(ServerUrlRules.changesServer(null, "https://a.example"));
        assertFalse(ServerUrlRules.changesServer("https://a.example", "https://A.example:443/x"));
        assertFalse(ServerUrlRules.changesServer("https://a.example/", "https://a.example./settings"));
        assertTrue(ServerUrlRules.changesServer("https://a.example", "https://b.example"));
        // #712 review: a same-host port or scheme change is another server.
        assertTrue(ServerUrlRules.changesServer("https://a.example", "https://A.example:8443/x"));
        assertTrue(ServerUrlRules.changesServer("https://a.example", "http://a.example"));
    }

    @Test
    public void onlyBundledPagesCount() {
        String local = "https://localhost";
        assertTrue(ServerUrlRules.isBundledPage("https://localhost/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage("https://hearth.example.com/settings", local));
        assertFalse(ServerUrlRules.isBundledPage("http://localhost/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage("https://localhost:3000/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage("https://localhost.evil.example/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage("https://localhost@evil.example/index.html", local));
        assertFalse(ServerUrlRules.isBundledPage(null, local));
    }

    @Test
    public void nativeCallsAreAllowedFromTheExactServerOrigin() {
        // #787: a bare host means https on port 443 to Capacitor, so the full
        // origin has to be there too.
        assertArrayEquals(
                new String[] {"hearth.local", "http://hearth.local:3000"},
                ServerUrlRules.allowedNavigation("http://hearth.local:3000"));
        assertArrayEquals(
                new String[] {"hearth.example.com", "https://hearth.example.com:8443"},
                ServerUrlRules.allowedNavigation("https://hearth.example.com:8443/base?x=1"));
        assertArrayEquals(
                new String[] {"hearth.example.com", "https://hearth.example.com"},
                ServerUrlRules.allowedNavigation("https://hearth.example.com"));
        assertArrayEquals(
                new String[] {"[::1]", "http://[::1]:3000"}, ServerUrlRules.allowedNavigation("http://[::1]:3000"));
    }

    @Test
    public void anAddressHearthWouldRefuseGetsNoNativeAccessOverHttp() {
        assertNull(ServerUrlRules.allowedNavigation(null));
        assertNull(ServerUrlRules.allowedNavigation("not a url"));
        assertArrayEquals(
                new String[] {"hearth.example.com"}, ServerUrlRules.allowedNavigation("http://hearth.example.com"));
        assertArrayEquals(
                new String[] {"hearth.local"}, ServerUrlRules.allowedNavigation("http://me:secret@hearth.local:3000"));
    }

    @Test
    public void anInternationalNameIsAllowedInTheFormTheWebViewUses() {
        assertArrayEquals(
                new String[] {"xn--bcher-kva.example", "https://xn--bcher-kva.example"},
                ServerUrlRules.allowedNavigation("https://b\u00fccher.example"));
    }

    // #1112: the plugin that hands over a shared file.
    @Test
    public void onlyTheSavedServerItselfMayTakeASharedFile() {
        String local = "https://localhost";
        String saved = "http://nas.local:3000";
        assertTrue(ServerUrlRules.mayCallPlugin("HearthShare", "http://nas.local:3000", local, saved));
        assertTrue(ServerUrlRules.mayCallPlugin("HearthShare", "http://NAS.local:3000/documents/inbox", local, saved + "/"));
        assertTrue(ServerUrlRules.mayCallPlugin("HearthShare", "https://hearth.example.com", local, "https://hearth.example.com:443"));
        assertTrue(ServerUrlRules.mayCallPlugin("HearthShare", "https://localhost/index.html", local, null));
        for (String page : new String[] {"https://nas.local", "https://nas.local:3000", "http://nas.local", "http://nas.local:8443", "http://other.local:3000", "null", null}) {
            assertFalse(page, ServerUrlRules.mayCallPlugin("HearthShare", page, local, saved));
        }
        // Saved as typed; the WebView reports the xn-- form.
        assertTrue(ServerUrlRules.mayCallPlugin("HearthShare", "https://xn--bcher-kva.example", local, "https://b\u00fccher.example"));
        assertFalse(ServerUrlRules.mayCallPlugin("HearthShare", "https://bucher.example", local, "https://b\u00fccher.example"));
        // An old WebView, or no saved server.
        assertFalse(ServerUrlRules.mayCallPlugin("HearthShare", "http://nas.local:3000", local, null));
        assertFalse(ServerUrlRules.mayCallPlugin("HearthShare", "http://nas.local:3000", local, ""));
    }

    @Test
    public void aServerPageMayCallOnlyThePluginsItUses() {
        String local = "https://localhost";
        for (String server : new String[] {"http://hearth.local:3000", "https://hearth.example.com", "https://localhost:3000", "http://localhost", "null", null}) {
            assertTrue(ServerUrlRules.mayCallPlugin("LocalNotifications", server, local, null));
            assertTrue(ServerUrlRules.mayCallPlugin("Network", server, local, null));
            for (String plugin : new String[] {"CapacitorSQLite", "Filesystem", "Preferences", "WebView", "CapacitorHttp", "ServerConfig", "SecureClipboard", "Purchases", "AnythingNew", null}) {
                assertFalse(plugin + " from " + server, ServerUrlRules.mayCallPlugin(plugin, server, local, server));
            }
        }
    }

    @Test
    public void theAppsOwnPageMayCallEveryPlugin() {
        assertTrue(ServerUrlRules.mayCallPlugin("CapacitorSQLite", "https://localhost", "https://localhost", null));
        assertTrue(ServerUrlRules.mayCallPlugin("Filesystem", "https://localhost/index.html", "https://localhost", null));
    }

    /** #799: the addresses the shell's and the iPhone app's copies are tested with too. */
    private static List<String> addressCases(String list) throws Exception {
        String json;
        // build.gradle adds tests/fixtures to the test resources.
        try (InputStream cases = ServerUrlRulesTest.class.getResourceAsStream("/server-address-cases.json")) {
            assertNotNull("server-address-cases.json is a test resource", cases);
            json = new String(cases.readAllBytes(), StandardCharsets.UTF_8);
        }
        String block = json.substring(json.indexOf("\"" + list + "\": ["));
        List<String> urls = new ArrayList<>();
        Matcher line = Pattern.compile("\n    \"([^\"]+)\"").matcher(block.substring(0, block.indexOf("\n  ]")));
        while (line.find()) urls.add(line.group(1));
        assertTrue(list + " has cases", urls.size() > 10);
        return urls;
    }

    @Test
    public void allowsHttpToHomeNetworkAddresses() throws Exception {
        for (String url : addressCases("allowed")) {
            assertEquals(url, ServerUrlRules.validServerUrl(url));
            assertFalse(url, ServerUrlRules.refusesLoad(url, url));
        }
    }

    @Test
    public void refusesHttpToOtherAddresses() throws Exception {
        List<String> urls = addressCases("refused");
        urls.add("http://example.com\\.local");
        urls.add("http://192.168.1.20\\@example.com");
        for (String url : urls) {
            assertNull(url, ServerUrlRules.validServerUrl(url));
            assertTrue(url, ServerUrlRules.refusesLoad(url, "https://hearth.example.com"));
        }
    }

    // Android's settings allow http everywhere, so this is what refuses it.
    @Test
    public void refusesToLoadHttpPagesThatArentLocal() {
        for (String url : new String[] {
            "http://hearth.example.com/login", "HTTP://hearth.example.com/", "http://8.8.8.8/", "http://172.32.0.1:3000/",
            "http://169.254.1.1/", "http://[fe80::1]/", "http://192.168.1.20@example.com/", "http://",
            // Not the address the person was warned about.
            "http://192.168.1.20/", "http://192.168.1.20:3001/", "http://192.168.1.21:3000/", "http://[fd00::1]/"
        }) {
            assertTrue(url, ServerUrlRules.refusesLoad(url, "http://192.168.1.20:3000/hearth"));
        }
        for (String url : new String[] {
            "http://192.168.1.20:3000/login?next=1", "http://hearth.local/", "http://localhost:3000/",
            "https://hearth.example.com/", "https://localhost/index.html", "data:text/plain,x", "blob:https://localhost/1", null
        }) {
            assertFalse(url, ServerUrlRules.refusesLoad(url, "http://192.168.1.20:3000/hearth"));
        }
    }

    // #799: http is opened only after a warning, so a server can't move the app to it.
    @Test
    public void aServerCantSendTheAppToAnotherHomeNetworkAddress() {
        assertTrue(ServerUrlRules.refusesLoad("http://192.168.1.20/login", "https://192.168.1.20"));
        assertTrue(ServerUrlRules.refusesLoad("http://192.168.1.20:3000/", "https://192.168.1.20:3000"));
        assertTrue(ServerUrlRules.refusesLoad("http://10.0.0.5/", "https://hearth.example.com"));
        assertTrue(ServerUrlRules.refusesLoad("http://10.0.0.5/", null));
        assertFalse(ServerUrlRules.refusesLoad("http://192.168.1.20/login", "http://192.168.1.20:80"));
        assertFalse(ServerUrlRules.refusesLoad("http://[fd00::1]:3000/login", "http://[fd00::1]:3000"));
    }

    @Test
    public void onlyOneAddressAsksForTheChooser() {
        // #1148
        assertTrue(ServerUrlRules.asksForChooser("hearth-app://choose-server"));
        for (String url : new String[] {"hearth-app://choose-server/?url=https://evil.example", "hearth-app://other", "https://choose-server", "https://localhost/"}) {
            assertFalse(url, ServerUrlRules.asksForChooser(url));
        }
    }
}
