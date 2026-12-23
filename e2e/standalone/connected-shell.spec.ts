import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

async function bootConnectedShell(
  page: Page,
  options: { mode?: "connected"; serverUrl?: string } = {},
) {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  await page.addInitScript(({ mode, serverUrl }) => {
    // What the native side keeps while the shell page is replaced (see
    // setServerUrl). It travels in window.name, which survives a reload.
<<<<<<< 2540600c36234ea70a9a95587334f12e655eddb0
    type NativeState = { preferences: [string, string][]; url: string; savedUrls: string[]; navigations: string[]; opened?: boolean };
=======
    type NativeState = { preferences: [string, string][]; url: string; savedUrls: string[]; navigations: string[] };
>>>>>>> 96e202f16b14ff22c63212b97fcb2f7c4edcdf9e
    const kept: NativeState | null = window.name ? JSON.parse(window.name) : null;
    window.name = "";
    const preferences = new Map<string, string>(kept?.preferences ?? []);
    const serverConfig = { url: kept?.url ?? serverUrl ?? "" };
    const savedUrls: string[] = kept?.savedUrls ?? [];
    const navigations: string[] = kept?.navigations ?? [];
    const importedCertificates: string[] = [];
    let beingReplaced = false;
<<<<<<< 2540600c36234ea70a9a95587334f12e655eddb0
    let opened = kept?.opened ?? false;
=======
>>>>>>> 96e202f16b14ff22c63212b97fcb2f7c4edcdf9e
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
        ServerConfig: {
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

test("a LAN IP address over http is refused, and the message says what works (#794)", async ({ page }) => {
  await bootConnectedShell(page);
  await connectTo(page, "http://192.168.1.20:3000");
  const status = page.locator("#connected-status");
  await expect(status).toContainText("names ending in .local or .home.arpa");
  await expect(status).toContainText("Use https:// for 192.168.1.20");
  expect(await savedUrls(page)).toEqual([]);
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

test("an IP address that fails over https says why http can't be used (#794)", async ({ page }) => {
  await bootConnectedShell(page);
  await connectTo(page, "192.168.1.20:3000");
  await expect.poll(() => connectedNavigations(page)).toEqual(["https://192.168.1.20:3000"]);
  // The native error path loads the shell again when the server can't be reached.
  await page.evaluate(() => {
    window.name = JSON.stringify({
      preferences: [["hearth.mobile.runtimeMode", "connected"]],
      url: "https://192.168.1.20:3000",
      savedUrls: [],
      navigations: [],
    });
  });
  await page.reload();
  const status = page.locator("#connected-status");
  await expect(status).toContainText("Could not reach https://192.168.1.20:3000");
  await expect(status).toContainText("needs https:// with an IP address. If your server doesn't use https, connect with a name ending in .local or .home.arpa.");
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
<<<<<<< 2540600c36234ea70a9a95587334f12e655eddb0
=======
  // #794: http is never offered for a public address.
  await expect(page.getByRole("button", { name: "Use http:// instead" })).toBeHidden();
>>>>>>> 96e202f16b14ff22c63212b97fcb2f7c4edcdf9e
  expect(await connectedNavigations(page)).toEqual([]);

  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect.poll(() => connectedNavigations(page)).toEqual([url]);
  await expect(page.locator("#connected-status")).toContainText(`Connecting to ${url}`);
  expect(pageErrors).toEqual([]);
});

<<<<<<< 2540600c36234ea70a9a95587334f12e655eddb0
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

=======
>>>>>>> 96e202f16b14ff22c63212b97fcb2f7c4edcdf9e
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
