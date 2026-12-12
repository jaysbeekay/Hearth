package com.hearthapp.app;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * #712: the checks the native ServerConfig plugin and MtlsWebViewClient apply,
 * kept free of Android types so they can be unit tested. The iOS copies are in
 * ios/App/App/ServerConfigPlugin.swift; the JS shell's are normalizeUrl and
 * allowsCleartext in ios-shell/www/app.js.
 */
final class ServerUrlRules {
    private static final List<String> CLEARTEXT_HOSTS = Arrays.asList("localhost", "127.0.0.1", "::1", "[::1]");
    private static final List<String> CLEARTEXT_SUFFIXES = Arrays.asList(".local", ".home.arpa");

    private ServerUrlRules() {}

    /**
     * The trimmed URL when it is https, or http to a local host, with a host
     * and no user info; otherwise null.
     */
    static String validServerUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim().replaceAll("/+$", "");
        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (Exception e) {
            return null;
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty() || uri.getRawUserInfo() != null) return null;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.equals("https")) return trimmed;
        if (scheme.equals("http") && allowsCleartext(host)) return trimmed;
        return null;
    }

    static boolean allowsCleartext(String hostname) {
        String host = hostname.toLowerCase(Locale.ROOT);
        if (CLEARTEXT_HOSTS.contains(host)) return true;
        for (String suffix : CLEARTEXT_SUFFIXES) if (host.endsWith(suffix)) return true;
        return false;
    }

    /** The lower-case host of a URL, or null. */
    static String hostOf(String url) {
        if (url == null) return null;
        try {
            String host = new URI(url.trim()).getHost();
            return host == null || host.isEmpty() ? null : host.toLowerCase(Locale.ROOT);
        } catch (Exception e) {
            return null;
        }
    }

    /** Whether a client-certificate challenge from this host may get the certificate. */
    static boolean isSavedServerHost(String challengeHost, String savedServerUrl) {
        String saved = hostOf(savedServerUrl);
        return saved != null && challengeHost != null && saved.equals(challengeHost.toLowerCase(Locale.ROOT));
    }

    /** Whether the page is one of the app's own bundled pages, not the remote server's. */
    static boolean isBundledPage(String pageUrl, String localUrl) {
        if (pageUrl == null || localUrl == null) return false;
        try {
            URI page = new URI(pageUrl);
            URI local = new URI(localUrl);
            return page.getScheme() != null
                    && page.getScheme().equalsIgnoreCase(local.getScheme())
                    && page.getHost() != null
                    && page.getHost().equalsIgnoreCase(local.getHost())
                    && page.getPort() == local.getPort();
        } catch (Exception e) {
            return false;
        }
    }
}
