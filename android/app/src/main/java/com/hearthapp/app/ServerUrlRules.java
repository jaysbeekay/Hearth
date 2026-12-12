package com.hearthapp.app;

import java.net.URI;
import java.net.URL;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * #712: the checks the native ServerConfig plugin and MtlsWebViewClient apply,
 * kept free of Android types so they can be unit tested. The iOS copies are in
 * ios/App/App/ServerConfigPlugin.swift; the JS shell's are normalizeUrl and
 * allowsCleartext in ios-shell/www/app.js. Addresses are parsed with
 * java.net.URL, as MainActivity does, so an address it accepts is accepted
 * here too.
 */
final class ServerUrlRules {
    private static final List<String> CLEARTEXT_HOSTS = Arrays.asList("localhost", "127.0.0.1", "::1");
    private static final List<String> CLEARTEXT_SUFFIXES = Arrays.asList(".local", ".home.arpa");

    private ServerUrlRules() {}

    private static URL parse(String value) {
        if (value == null) return null;
        try {
            return new URL(value.trim());
        } catch (Exception e) {
            return null;
        }
    }

    /** Lower case, without IPv6 brackets or a trailing dot. */
    static String normaliseHost(String host) {
        if (host == null) return null;
        String h = host.toLowerCase(Locale.ROOT);
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return h.isEmpty() ? null : h;
    }

    /**
     * The trimmed URL when it is https, or http to a local host, with a host
     * and no user info; otherwise null. (Stricter than normalizeUrl in app.js
     * on user info, which a server address never needs.)
     */
    static String validServerUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim().replaceAll("/+$", "");
        URL url = parse(trimmed);
        if (url == null) return null;
        String host = normaliseHost(url.getHost());
        if (host == null || url.getUserInfo() != null) return null;
        String scheme = url.getProtocol().toLowerCase(Locale.ROOT);
        if (scheme.equals("https")) return trimmed;
        if (scheme.equals("http") && allowsCleartext(host)) return trimmed;
        return null;
    }

    static boolean allowsCleartext(String hostname) {
        String host = normaliseHost(hostname);
        if (host == null) return false;
        if (CLEARTEXT_HOSTS.contains(host)) return true;
        for (String suffix : CLEARTEXT_SUFFIXES) if (host.endsWith(suffix)) return true;
        return false;
    }

    /** The normalised host of a URL, or null. */
    static String hostOf(String url) {
        URL parsed = parse(url);
        return parsed == null ? null : normaliseHost(parsed.getHost());
    }

    /** The port a URL connects to, filling in the scheme's default. */
    static int portOf(String url) {
        URL parsed = parse(url);
        if (parsed == null) return -1;
        return parsed.getPort() != -1 ? parsed.getPort() : parsed.getDefaultPort();
    }

    /**
     * Whether a client-certificate challenge from host:port is the saved
     * server, so may get the certificate. A port of -1 means unknown and only
     * the host is compared.
     */
    static boolean isSavedServer(String challengeHost, int challengePort, String savedServerUrl) {
        String saved = hostOf(savedServerUrl);
        String host = normaliseHost(challengeHost);
        if (saved == null || !saved.equals(host)) return false;
        return challengePort == -1 || challengePort == portOf(savedServerUrl);
    }

    /**
     * The scheme, host and effective port of a URL, e.g. "https://a.example:443",
     * or null. Two URLs with the same origin reach the same server.
     */
    static String originOf(String url) {
        URL parsed = parse(url);
        String host = parsed == null ? null : normaliseHost(parsed.getHost());
        if (host == null) return null;
        return parsed.getProtocol().toLowerCase(Locale.ROOT) + "://" + host + ":" + portOf(url);
    }

    /**
     * Whether a new server URL reaches a different server from the saved one:
     * another scheme, host or port (#712 review: a same-host port or scheme
     * change is a different server too). False when nothing is saved yet.
     */
    static boolean changesServer(String savedServerUrl, String newServerUrl) {
        String saved = originOf(savedServerUrl);
        return saved != null && !saved.equals(originOf(newServerUrl));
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
