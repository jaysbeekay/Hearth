import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

async function bootConnectedShell(
  page: Page,
  options: { mode?: "connected"; serverUrl?: string; siriPath?: string; chooserAsked?: boolean } = {},
) {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  await page.addInitScript(({ mode, serverUrl, siriPath, chooserAsked }) => {
    // What the native side keeps while the shell page is replaced (see
    // setServerUrl). It travels in window.name, which survives a reload.
    type NativeState = { preferences: [string, string][]; url: string; savedUrls: string[]; navigations: string[]; opened?: boolean };
    const kept: NativeState | null = window.name ? JSON.parse(window.name) : null;
    window.name = "";
    const preferences = new Map<string, string>(kept?.preferences ?? []);
    const serverConfig = { url: kept?.url ?? serverUrl ?? "" };
    const savedUrls: string[] = kept?.savedUrls ?? [];
    const navigations: string[] = kept?.navigations ?? [];
    const importedCertificates: string[] = [];
    let beingReplaced = false;
    let asked = kept ? false : (chooserAsked ?? false);
    // The native side drops a route after 15 seconds, so none is left after a reload.
    let waitingPath = kept ? undefined : siriPath;
    let opened = kept?.opened ?? false;
    if (mode && !kept) preferences.set("hearth.mobile.runtimeMode", mode);

    (window as Window & { Capacitor?: unknown; __hearthStandaloneTest?: unknown }).__hearthStandaloneTest = {
      savedUrls,
      navigations,
      importedCertificates,
      onConnectedNavigate: (url: string) => {
        // A page whose web view is being replaced can't open anything.
        if (!beingReplaced) navigations.push(url);
      },
    };
    (window as Window & { Capacitor?: unknown }).Capacitor = {
      Plugins: {
        Preferences: {
          get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
          set: async ({ key, value }: { key: string; value: string }) => {
            preferences.set(key, value);
          },
          remove: async ({ key }: { key: string }) => {
            preferences.delete(key);
          },
        },
        Intents: {
          // Like the native plugin, gives a waiting route out once (#533).
          consumePendingRoute: async () => {
            const path = waitingPath;
            waitingPath = undefined;
            return path ? { route: "addContract", path } : {};
          },
        },
        ServerConfig: {
          // Like the native plugins, says so once (#1148).
          takeChooserRequest: async () => {
            const answer = { asked };
            asked = false;
            return answer;
          },
          getServerUrl: async () => {
            // Like the native plugins, says so once.
            const answer = { url: serverConfig.url, opened };
            opened = false;
            return answer;
          },
          setServerUrl: async ({ url }: { url: string }) => {
            serverConfig.url = url;
            savedUrls.push(url);
            // Both native plugins resolve the call and then rebuild the shell,
            // so the old page runs on for a moment before the new one loads.
            beingReplaced = true;
            setTimeout(() => {
              const state: NativeState = { preferences: [...preferences], url, savedUrls, navigations };
              window.name = JSON.stringify(state);
              location.reload();
            }, 50);
            return {};
          },
          importClientCertificate: async () => {
            importedCertificates.push("Test certificate");
            return { label: "Test certificate" };
          },
        },
      },
    };
  }, options);

  await page.goto(shellUrl);
  return { pageErrors };
}

function connectedNavigations(page: Page) {
  return page.evaluate(
    () => (window as Window & { __hearthStandaloneTest?: { navigations: string[] } }).__hearthStandaloneTest?.navigations,
  );
}

test("connected shell rejects unsafe public HTTP server URLs", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await page.locator("#server-url").fill("http://example.com");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  await expect(page.locator("#connected-status")).toContainText("http:// isn't encrypted");
  const state = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { savedUrls: string[]; navigations: string[] } }).__hearthStandaloneTest;
  });
  expect(state?.savedUrls).toEqual([]);
  expect(state?.navigations).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("connected shell saves and opens HTTPS self-hosted server URLs once, after the native reload (#781)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await page.locator("#server-url").fill("https://hearth.example.com///");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  await expect.poll(() => connectedNavigations(page)).toEqual(["https://hearth.example.com"]);
  await expect(page.locator("#connected-status")).toContainText("Connecting to https://hearth.example.com");
  const state = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { savedUrls: string[]; navigations: string[] } }).__hearthStandaloneTest;
  });
  expect(state?.savedUrls).toEqual(["https://hearth.example.com"]);
  expect(state?.navigations).toEqual(["https://hearth.example.com"]);
  expect(pageErrors).toEqual([]);
});

test("connected shell allows local HTTP development and imports client certificates", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await page.locator("#server-url").fill("http://localhost:3000");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://localhost:3000"]);
  await page.getByRole("button", { name: "Import client certificate" }).click();

  await expect(page.locator("#connected-status")).toContainText("Imported certificate: Test certificate");
  const state = await page.evaluate(() => {
    return (window as Window & {
      __hearthStandaloneTest?: {
        savedUrls: string[];
        navigations: string[];
        importedCertificates: string[];
      };
    }).__hearthStandaloneTest;
  });
  expect(state?.savedUrls).toEqual(["http://localhost:3000"]);
  expect(state?.navigations).toEqual(["http://localhost:3000"]);
  expect(state?.importedCertificates).toEqual(["Test certificate"]);
  expect(pageErrors).toEqual([]);
});

function savedUrls(page: Page) {
  return page.evaluate(() => (window as Window & { __hearthStandaloneTest?: { savedUrls: string[] } }).__hearthStandaloneTest?.savedUrls);
}

async function connectTo(page: Page, address: string) {
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await page.locator("#server-url").fill(address);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
}

test("an address typed without https:// connects over https (#794)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  await connectTo(page, " hearth.example.com/ ");
  await expect.poll(() => connectedNavigations(page)).toEqual(["https://hearth.example.com"]);
  expect(await savedUrls(page)).toEqual(["https://hearth.example.com"]);
  expect(pageErrors).toEqual([]);
});

test("typed and saved addresses connect on iOS 16, which has no URL.canParse (#794)", async ({ page, context }) => {
  await context.addInitScript(() => {
    delete (URL as { canParse?: unknown }).canParse;
  });
  const typed = await bootConnectedShell(page);
  await connectTo(page, "hearth.example.com");
  await expect.poll(() => connectedNavigations(page)).toEqual(["https://hearth.example.com"]);
  expect(typed.pageErrors).toEqual([]);

  const reopened = await context.newPage();
  const saved = await bootConnectedShell(reopened, { mode: "connected", serverUrl: "https://saved.hearth.example" });
  await expect.poll(() => connectedNavigations(reopened)).toEqual(["https://saved.hearth.example"]);
  expect(saved.pageErrors).toEqual([]);
});

test("http to an address outside the home network is refused, and the message says what works (#799)", async ({ page }) => {
  await bootConnectedShell(page);
  const status = page.locator("#connected-status");
  for (const host of ["172.32.0.1", "169.254.1.1", "8.8.8.8"]) {
    await page.evaluate(() => (window as unknown as { show: (screen: string) => void }).show("mode"));
    await connectTo(page, `http://${host}:3000`);
    await expect(status).toContainText("home network addresses such as 192.168.1.20, and names ending in .local or .home.arpa");
    await expect(status).toContainText(`Use https:// for ${host}`);
    await expect(page.locator("#http-warning-screen")).toBeHidden();
  }
  expect(await savedUrls(page)).toEqual([]);
});

test("a home network address over http warns first, and Cancel connects to nothing (#799)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  await connectTo(page, "http://192.168.1.20:3000");
  const warning = page.locator("#http-warning-screen");
  await expect(warning).toContainText(
    "Traffic to http://192.168.1.20:3000 isn't encrypted, so others on the same network could read it, passwords included. Only connect to a server you trust.",
  );
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await expect(cancel).toHaveAccessibleDescription(/isn't encrypted/);
  await cancel.click();
  await expect(warning).toBeHidden();
  await expect(page.locator("#connected-status")).toHaveText("Not connected.");
  expect(await savedUrls(page)).toEqual([]);
  expect(await connectedNavigations(page)).toEqual([]);

  // Turning it down isn't remembered.
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await expect(connect).toBeFocused();
  await connect.click();
  await expect(warning).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Connect anyway opens the address once, and the next try asks again (#799)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  const warning = page.locator("#http-warning-screen");
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await connectTo(page, "http://192.168.1.20:3000");
  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://192.168.1.20:3000"]);
  expect(await savedUrls(page)).toEqual(["http://192.168.1.20:3000"]);

  // The pass was for that one connection.
  await connect.click();
  await expect(warning).toContainText("http://192.168.1.20:3000");
  expect(await savedUrls(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Cancel" }).click();

  // A pass for one address doesn't open another: a port is part of the address.
  await page.evaluate(() =>
    (window as unknown as { Capacitor: { Plugins: { Preferences: { set(o: { key: string; value: string }): Promise<void> } } } }).Capacitor.Plugins.Preferences.set({
      key: "hearth.mobile.httpPass",
      value: JSON.stringify({ origin: "http://192.168.1.20:3000", at: Date.now() }),
    }),
  );
  await page.locator("#server-url").fill("http://192.168.1.20:3001");
  await connect.click();
  await expect(warning).toContainText("http://192.168.1.20:3001");
  expect(await savedUrls(page)).toHaveLength(1);
  expect(pageErrors).toEqual([]);
});

test("a saved home network address isn't opened at launch until its warning is accepted (#799)", async ({ page, context }) => {
  const serverUrl = "http://10.0.0.5:3000";
  const { pageErrors } = await bootConnectedShell(page, { mode: "connected", serverUrl });
  await expect(page.locator("#http-warning-screen")).toContainText(serverUrl);
  expect(await connectedNavigations(page)).toEqual([]);
  expect(pageErrors).toEqual([]);

  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual([serverUrl]);

  // The next start asks again: the pass was used up by that connection, and
  // neither an old one left behind (a minute or more) nor an answer an
  // earlier build remembered for the address counts.
  expect(
    await page.evaluate(() =>
      (window as unknown as { Capacitor: { Plugins: { Preferences: { get(o: { key: string }): Promise<{ value: string | null }> } } } }).Capacitor.Plugins.Preferences.get({ key: "hearth.mobile.httpPass" }),
    ),
  ).toEqual({ value: null });
  const nextStart = await context.newPage();
  await nextStart.addInitScript(({ url, origin }) => {
    if (window.name) return;
    // A later start, not a retry: no attempt from the page above still counts.
    localStorage.clear();
    window.name = JSON.stringify({
      preferences: [
        ["hearth.mobile.runtimeMode", "connected"],
        ["hearth.mobile.httpPass", JSON.stringify({ origin, at: Date.now() - 61_000 })],
        [`hearth.mobile.httpAccepted:${origin}`, "yes"],
      ],
      url,
      savedUrls: [],
      navigations: [],
    });
  }, { url: serverUrl, origin: serverUrl });
  await bootConnectedShell(nextStart);
  await expect(nextStart.locator("#http-warning-screen")).toContainText(serverUrl);
  expect(await connectedNavigations(nextStart)).toEqual([]);
});

test("Connect anyway asks again when the address couldn't be saved (#799)", async ({ page }) => {
  await bootConnectedShell(page);
  await page.evaluate(() => {
    const { ServerConfig } = (window as unknown as { Capacitor: { Plugins: { ServerConfig: { setServerUrl: unknown } } } }).Capacitor.Plugins;
    ServerConfig.setServerUrl = async () => Promise.reject(new Error("Cancelled"));
  });
  await connectTo(page, "http://192.168.1.20:3000");
  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect(page.locator("#connected-status")).toHaveText("Server not changed.");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.locator("#http-warning-screen")).toBeVisible();
});

test("a Siri shortcut waits behind the http warning, and opens once it is accepted (#799)", async ({ page }) => {
  await bootConnectedShell(page, { mode: "connected", serverUrl: "http://10.0.0.5:3000", siriPath: "/contracts/new" });
  await expect(page.locator("#http-warning-screen")).toBeVisible();
  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://10.0.0.5:3000/contracts/new"]);
});

test("a Siri shortcut is dropped when the http warning is turned down (#799)", async ({ page }) => {
  await bootConnectedShell(page, { mode: "connected", serverUrl: "http://10.0.0.5:3000", siriPath: "/contracts/new" });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://10.0.0.5:3000"]);
});

test("an address that can't be one is refused in plain words (#794)", async ({ page }) => {
  await bootConnectedShell(page);
  for (const address of ["my server", "ftp://hearth.local", "https://", "http:/hearth.local", "https:hearth.example.com", "https://me:secret@hearth.example.com"]) {
    await page.evaluate(() => (window as unknown as { show: (screen: string) => void }).show("mode"));
    await connectTo(page, address);
    await expect(page.locator("#connected-status")).toContainText("That isn't a server address. Try one like hearth.example.com.");
  }
  expect(await savedUrls(page)).toEqual([]);
});

test("a local server that fails over https offers http, and never switches by itself (#794)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page);
  const tryHttp = page.getByRole("button", { name: "Use http:// instead" });
  await connectTo(page, "hearth.local:3000");
  await expect.poll(() => connectedNavigations(page)).toEqual(["https://hearth.local:3000"]);
  await expect(tryHttp).toBeHidden();

  // As in "bounced back once": the native error path loads the shell again.
  await page.evaluate(() => {
    const kept = (window as unknown as { __hearthStandaloneTest: { savedUrls: string[] } }).__hearthStandaloneTest;
    window.name = JSON.stringify({
      preferences: [["hearth.mobile.runtimeMode", "connected"]],
      url: "https://hearth.local:3000",
      savedUrls: kept.savedUrls,
      navigations: [],
    });
  });
  await page.reload();
  await expect(page.locator("#connected-status")).toContainText("Could not reach https://hearth.local:3000");
  await expect(page.locator("#connected-status")).toContainText("http:// isn't encrypted, so only use it on your own network.");
  expect(await connectedNavigations(page)).toEqual([]);

  await tryHttp.click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://hearth.local:3000"]);
  expect(await savedUrls(page)).toEqual(["https://hearth.local:3000", "http://hearth.local:3000"]);
  expect(pageErrors).toEqual([]);
});

async function failsOverHttps(page: Page, url: string) {
  await bootConnectedShell(page);
  await connectTo(page, url.replace("https://", ""));
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);
  // The native error path loads the shell again when the server can't be reached.
  await page.evaluate((saved) => {
    window.name = JSON.stringify({
      preferences: [["hearth.mobile.runtimeMode", "connected"]],
      url: saved,
      savedUrls: [],
      navigations: [],
    });
  }, url);
  await page.reload();
  await expect(page.locator("#connected-status")).toContainText(`Could not reach ${url}`);
}

test("a home network address that fails over https offers http, with the warning (#799)", async ({ page }) => {
  await failsOverHttps(page, "https://192.168.1.20:3000");
  await page.getByRole("button", { name: "Use http:// instead" }).click();
  await expect(page.locator("#http-warning-screen")).toContainText("http://192.168.1.20:3000");
  expect(await savedUrls(page)).toEqual([]);
  await page.getByRole("button", { name: "Connect anyway" }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual(["http://192.168.1.20:3000"]);
});

test("another IP address that fails over https says why http can't be used (#794)", async ({ page }) => {
  await failsOverHttps(page, "https://203.0.113.20:3000");
  await expect(page.locator("#connected-status")).toContainText(
    "needs https:// with this IP address. If your server doesn't use https, connect with its home network address or a name ending in .local or .home.arpa.",
  );
  await expect(page.getByRole("button", { name: "Use http:// instead" })).toBeHidden();
});

test("the connect screen explains self-hosted and keeps its buttons apart (#794)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootConnectedShell(page);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.getByText("it runs on your own computer or server")).toBeVisible();
  const connect = await page.getByRole("button", { name: "Connect", exact: true }).boundingBox();
  const cert = await page.getByRole("button", { name: "Import client certificate" }).boundingBox();
  expect(cert!.y - (connect!.y + connect!.height)).toBeGreaterThanOrEqual(12);
});

test("connected shell autoconnects to a remembered server once", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page, {
    mode: "connected",
    serverUrl: "https://saved.hearth.example",
  });

  await expect(page.locator("#connected-screen")).toBeVisible();
  await expect(page.locator("#server-url")).toHaveValue("https://saved.hearth.example");
  const state = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { navigations: string[] } }).__hearthStandaloneTest;
  });
  expect(state?.navigations).toEqual(["https://saved.hearth.example"]);
  expect(pageErrors).toEqual([]);
});

test("connected shell reports a server that bounced back once, then lets Connect try again (#781)", async ({ page }) => {
  const url = "https://saved.hearth.example";
  const { pageErrors } = await bootConnectedShell(page, { mode: "connected", serverUrl: url });
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);

  // The native error path loads the shell again when the server can't be reached.
  await page.reload();
  await expect(page.locator("#connected-status")).toContainText(`Could not reach ${url}`);
  // #794: http is never offered for a public address.
  await expect(page.getByRole("button", { name: "Use http:// instead" })).toBeHidden();
  expect(await connectedNavigations(page)).toEqual([]);

  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);
  await expect(page.locator("#connected-status")).toContainText(`Connecting to ${url}`);
  expect(pageErrors).toEqual([]);
});

test("connected shell reconnects by itself when a page fails after the server had opened (#781)", async ({ page }) => {
  const url = "https://saved.hearth.example";
  const { pageErrors } = await bootConnectedShell(page, { mode: "connected", serverUrl: url });
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);

  // Hearth opened, then a later page failed and the native side came back here.
  await page.evaluate((saved) => {
    window.name = JSON.stringify({
      preferences: [["hearth.mobile.runtimeMode", "connected"]],
      url: saved,
      savedUrls: [],
      navigations: [],
      opened: true,
    });
  }, url);
  await page.reload();
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);
  await expect(page.locator("#connected-status")).toContainText(`Connecting to ${url}`);

  // This time it never opened, so the app says so instead of trying forever.
  await page.reload();
  await expect(page.locator("#connected-status")).toContainText(`Could not reach ${url}`);
  expect(await connectedNavigations(page)).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("connected shell doesn't keep retrying a server that takes a long time to fail (#781)", async ({ page }) => {
  const url = "https://saved.hearth.example";
  const { pageErrors } = await bootConnectedShell(page, { mode: "connected", serverUrl: url });
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);

  // A server that is switched off can take a minute to fail.
  const aMinutePasses = () =>
    page.evaluate((saved) => {
      localStorage.setItem("lastConnectAttempt", JSON.stringify({ url: saved, ts: Date.now() - 60_000 }));
    }, url);
  await aMinutePasses();
  await page.reload();
  await expect(page.locator("#connected-status")).toContainText(`Could not reach ${url}`);
  expect(await connectedNavigations(page)).toEqual([]);

  // The next launch has a new web view, so it tries again by itself.
  await aMinutePasses();
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);
  expect(pageErrors).toEqual([]);
});

test("a confirmed Change server or mode opens the first screen, and the server can be opened again (#1148)", async ({ page }) => {
  const { pageErrors } = await bootConnectedShell(page, { mode: "connected", serverUrl: "https://hearth.example.com", chooserAsked: true });
  await expect(page.getByRole("button", { name: "Connect to my server" })).toBeVisible();
  expect(await connectedNavigations(page)).toEqual([]);

  // The address is kept, so going back is two taps.
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.locator("#server-url")).toHaveValue("https://hearth.example.com");
  expect(await connectedNavigations(page)).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("the app opens the saved server when the chooser wasn't asked for (#1148)", async ({ page }) => {
  await bootConnectedShell(page, { mode: "connected", serverUrl: "https://hearth.example.com" });
  await expect.poll(() => connectedNavigations(page)).toEqual(["https://hearth.example.com"]);
});
