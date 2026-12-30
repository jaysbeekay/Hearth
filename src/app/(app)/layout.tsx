import { itemsAreCanonical } from "@/lib/items/canonical";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { Sidebar } from "@/components/Sidebar";
import { BackLinkProvider } from "@/components/BackLink";
import { TopBar } from "@/components/TopBar";
import { BottomNav } from "@/components/BottomNav";
import { OfflineBanner } from "@/components/OfflineBanner";
import { OfflineSyncManager } from "@/components/OfflineSyncManager";
import { OfflineSessionGuard } from "@/components/OfflineSessionGuard";
import { DeviceReminderSync } from "@/components/DeviceReminderSync";
import { SharedFileIntake } from "@/components/SharedFileIntake";
import { GlobalSearch } from "@/components/GlobalSearch";
import { AddSheet } from "@/components/AddSheet";
import { ToastContainer } from "@/components/Toast";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { getAssistantAvailability } from "@/lib/assistant/enablement";
import { ASSISTANT_PANEL_COOKIE, isAssistantPanelOpen } from "@/lib/assistant/panelCookie";
import { AssistantPanel } from "@/components/AssistantPanel";
import { getUserPreferences } from "@/lib/userPreferences";
import { getInboxCount } from "@/lib/documents/stats";
import { DateFormatProvider } from "@/components/DateFormatProvider";
import { CanWriteProvider } from "@/components/CanWriteProvider";
import { MemberIdProvider } from "@/components/OnForThisPhone";
import { canWrite } from "@/lib/readOnly";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  // Icon components can't cross the server/client boundary as props, so we
  // only pass the enabled module keys down and let Sidebar/BottomNav build
  // their own nav item list (with icons) on the client.
  // The Inbox badge count refreshes with this layout (after a server action, router.refresh() or a full load), not live.
  const [enabledModulesSet, assistant, { dateFormat, displayTimeZone }, inboxCount, cookieStore, itemsCanonical] = await Promise.all([
    getEnabledModuleKeys(),
    getAssistantAvailability(),
    getUserPreferences(),
    getInboxCount(),
    cookies(),
    itemsAreCanonical(),
  ]);
  const enabledModules = [...enabledModulesSet];
  // The Assistant nav item shows only when the household switched it on and
  // a provider is saved.
  const chatConfigured = assistant.available;

  return (
    <DateFormatProvider dateFormat={dateFormat} timeZone={displayTimeZone}>
    <CanWriteProvider canWrite={canWrite(session)}>
    <BackLinkProvider>
    <MemberIdProvider userId={session.user.id}>
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only-focusable">
        Skip to content
      </a>
      <Sidebar
        userName={session.user.name ?? ""}
        userEmail={session.user.email ?? ""}
        enabledModules={enabledModules}
        chatConfigured={chatConfigured}
        itemsCanonical={itemsCanonical}
        inboxCount={inboxCount}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* One sticky block on phones, so the banner sits below the header. */}
        <div className="sticky top-0 z-20 md:contents">
          <TopBar />
          <OfflineBanner />
        </div>
        <OfflineSessionGuard
          userId={session.user.id}
          canWrite={canWrite(session)}
          expires={session.expires}
        />
        <DeviceReminderSync userId={session.user.id} />
        <SharedFileIntake canWrite={canWrite(session)} />
        <OfflineSyncManager />
        <main id="main" className="flex-1 px-4 py-6 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-8 md:pb-8 md:pt-[calc(2rem+env(safe-area-inset-top))]">
          {children}
        </main>
      </div>
      {assistant.available && (
        <AssistantPanel
          // Chats are private: a different account signing in on the same
          // browser gets a fresh panel, never the previous one's chat state.
          key={session.user.id}
          initialOpen={isAssistantPanelOpen(cookieStore.get(ASSISTANT_PANEL_COOKIE)?.value)}
        />
      )}
      <BottomNav
        enabledModules={enabledModules}
        chatConfigured={chatConfigured}
        itemsCanonical={itemsCanonical}
        inboxCount={inboxCount}
        userName={session.user.name ?? ""}
        userEmail={session.user.email ?? ""}
      />
      <GlobalSearch />
      <AddSheet enabledModules={enabledModules} itemsCanonical={itemsCanonical} />
      <ToastContainer />
    </div>
    </MemberIdProvider>
    </BackLinkProvider>
    </CanWriteProvider>
    </DateFormatProvider>
  );
}
