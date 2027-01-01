package com.hearthapp.app;

import java.net.IDN;
import java.net.URI;
import java.net.URL;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * #712: the checks the native ServerConfig plugin and MtlsWebViewClient apply,
 * kept free of Android types so they can be unit tested. The iOS copies are in
 * ios/App/App/ServerUrlRules.swift; the JS shell's are normalizeUrl and
 * allowsCleartext in ios-shell/www/app.js. Addresses are parsed with
 * java.net.URL, as MainActivity does, so an address it accepts is accepted
 * here too.
 */
final class ServerUrlRules {
    private static final List<String> CLEARTEXT_HOSTS = Arrays.asList("localhost", "127.0.0.1", "::1", "[::1]");
    private static final List<String> CLEARTEXT_SUFFIXES = Arrays.asList(".local", ".home.arpa");
    /**
     * #799: home network IP addresses (10/8, 172.16/12, 192.168/16 and
     * fc00::/7), in their usual spelling only. The same pattern is in the other
     * two copies; tests/fixtures/server-address-cases.json covers all three.
     */
    private static final Pattern HOME_NETWORK_ADDRESS = Pattern.compile(
            "(?:10(?:\\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}|"
                    + "(?:172\\.(?:1[6-9]|2[0-9]|3[01])|192\\.168)(?:\\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2}|\\[f[cd][0-9a-f]{2}:[0-9a-f:]*\\])");
    private static final Pattern LABEL = Pattern.compile("[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?");
    private static final Pattern IPV6_LITERAL = Pattern.compile("[0-9a-f:.]+");

    /** #732: shown in the native dialog before a certificate import. */
    static final String IMPORT_CONFIRMATION_MESSAGE =
            "Only continue if you chose Import certificate on Hearth's setup screen.";

    /**
     * What the web app uses in the phone app (src/lib/nativeReminders.ts,
     * nativeShare.ts and useOnlineStatus.ts), and Capacitor's own console
     * logging. HearthShare holds only the file the member sent to Hearth, for
     * the server to take (#1112). The iOS copy is in MainViewController.swift.
     */
    private static final List<String> SERVER_PAGE_PLUGINS = Arrays.asList("LocalNotifications", "Network", "Console", "HearthShare");

    static final String CHOOSER_CONFIRMATION_MESSAGE =
            "Hearth will leave this server and show its first screen. Your records stay on the server, "
                    + "and its address is kept so you can connect again.";

    /**
     * #1148: the link "Change server or mode" on a server's page. It only asks:
     * ServerConfigPlugin confirms with the person before anything opens. The
     * same address is in src/components/ChangeServerLink.tsx.
     */
    static boolean asksForChooser(String url) {
        return "hearth-app://choose-server".equals(url);
    }

    private ServerUrlRules() {}

    /**
     * Whether a page may call a native plugin: any for the app's own page, only
     * the ones above for a server's. The rest reach data kept on the phone.
     * HearthShare hands over a document, so it also needs the page to be on
     * the saved server itself: the WebView lets the same host open on another
     * port or scheme, which can be a different service.
     */
    static boolean mayCallPlugin(String pluginId, String pageUrl, String localUrl, String savedServerUrl) {
        if (isBundledPage(pageUrl, localUrl)) return true;
        if (!SERVER_PAGE_PLUGINS.contains(pluginId)) return false;
        if (!"HearthShare".equals(pluginId)) return true;
        String page = asciiOrigin(pageUrl);
        return page != null && page.equals(asciiOrigin(savedServerUrl));
    }

    /**
     * originOf with an international name in the xn-- form the WebView
     * reports, so a server saved as typed still matches its own pages.
     */
    private static String asciiOrigin(String url) {
        URL parsed = parse(url);
        String host = parsed == null ? null : normaliseHost(parsed.getHost());
        if (host == null) return null;
        if (!host.contains(":")) {
            try {
                host = IDN.toASCII(host, IDN.ALLOW_UNASSIGNED).toLowerCase(Locale.ROOT);
            } catch (IllegalArgumentException e) {
                return null;
            }
        }
        return parsed.getProtocol().toLowerCase(Locale.ROOT) + "://" + host + ":" + portOf(url);
    }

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
     * The trimmed URL when it is https, or http to a local host (a name or a
     * home network IP address), with a host
     * and no user info; otherwise null. (Stricter than normalizeUrl in app.js
     * on user info, which a server address never needs.)
     */
    static String validServerUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim().replaceAll("/+$", "");
        URL url = parse(trimmed);
        if (url == null) return null;
        String host = url.getHost();
        if (!isValidHost(host) || url.getUserInfo() != null) return null;
        String scheme = url.getProtocol().toLowerCase(Locale.ROOT);
        if (scheme.equals("https")) return trimmed;
        if (scheme.equals("http") && allowsCleartext(host)) return trimmed;
        return null;
    }

    /**
     * #733: java.net.URL takes almost any host, so check it: dot-separated
     * labels of letters, digits and inner hyphens, 1 to 63 each (IDN hosts
     * are checked in their xn-- form), or a well-formed bracketed IPv6 literal.
     */
    static boolean isValidHost(String rawHost) {
        if (rawHost == null) return false;
        String raw = rawHost.toLowerCase(Locale.ROOT);
        if (raw.startsWith("[") && raw.endsWith("]")) {
            // java.net.URI checks an IPv6 literal against RFC 2732, which
            // java.net.URL doesn't.
            if (!IPV6_LITERAL.matcher(raw.substring(1, raw.length() - 1)).matches()) return false;
            try {
                return new URI("https://" + raw + "/").getHost() != null;
            } catch (Exception e) {
                return false;
            }
        }
        String host = raw.endsWith(".") ? raw.substring(0, raw.length() - 1) : raw;
        String ascii;
        try {
            ascii = IDN.toASCII(host, IDN.ALLOW_UNASSIGNED).toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (ascii.isEmpty() || ascii.length() > 253) return false;
        for (String label : ascii.split("\\.", -1)) {
            if (!LABEL.matcher(label).matches()) return false;
        }
        return true;
    }

    static boolean allowsCleartext(String hostname) {
        if (hostname == null) return false;
        String host = hostname.toLowerCase(Locale.ROOT);
        if (CLEARTEXT_HOSTS.contains(host) || HOME_NETWORK_ADDRESS.matcher(host).matches()) return true;
        for (String suffix : CLEARTEXT_SUFFIXES) if (host.endsWith(suffix)) return true;
        return false;
    }

    /**
     * #799: whether the app must not load this URL because it is http to an
     * address that isn't local, or to a home network IP address that isn't the
     * saved server: the person was warned about that one scheme, address and
     * port, and a server mustn't be able to send the app to another. Android's
     * network security config can't name address ranges, so it allows http
     * everywhere and this decides.
     */
    static boolean refusesLoad(String url, String savedServerUrl) {
        if (url == null || !url.regionMatches(true, 0, "http:", 0, 5)) return false;
        URL parsed = parse(url);
        if (parsed == null || !allowsCleartext(parsed.getHost())) return true;
        return HOME_NETWORK_ADDRESS.matcher(parsed.getHost().toLowerCase(Locale.ROOT)).matches()
                && !originOf(url).equals(originOf(savedServerUrl));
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
     * The allowNavigation entries for the saved server, or null if it isn't a
     * URL. The host lets the WebView open it. #787: Capacitor reads a bare host
     * as https on port 443 when deciding which pages may call native plugins,
     * so the exact origin is listed too, for http and for other ports.
     */
    static String[] allowedNavigation(String serverUrl) {
        URL url = parse(serverUrl);
        if (url == null || url.getHost().isEmpty()) return null;
        String host = url.getHost();
        if (!host.startsWith("[")) {
            try {
                // A rule the WebView can't read makes Capacitor drop the origin
                // check altogether, so use the xn-- form its pages report.
                host = IDN.toASCII(host, IDN.ALLOW_UNASSIGNED);
            } catch (IllegalArgumentException e) {
                return null;
            }
        }
        if (validServerUrl(serverUrl) == null) return new String[] {host};
        String port = url.getPort() == -1 ? "" : ":" + url.getPort();
        return new String[] {host, url.getProtocol().toLowerCase(Locale.ROOT) + "://" + host + port};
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
