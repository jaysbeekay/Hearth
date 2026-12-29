import { prisma } from "@/lib/prisma";
import { toTranscript } from "@/lib/chat/transcript";

// Plain data-fetchers (not a "use server" action file) — called from the
// Assistant server component, not invoked directly from the client.

export async function listChatThreads(userId: string) {
  return prisma.chatThread.findMany({
    where: { createdById: userId },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, updatedAt: true },
  });
}

export async function getChatThreadMessages(userId: string, threadId: string) {
  const thread = await prisma.chatThread.findUnique({ where: { id: threadId } });
  if (!thread || thread.createdById !== userId) return null;

  // And proposals' tool results, which come back as read-only notes (#610).
  // Other tool results (record lists, which can be large) aren't read.
  const rows = await prisma.chatMessage.findMany({
    where: {
      threadId,
      OR: [{ role: { in: ["USER", "ASSISTANT"] } }, { role: "TOOL", toolName: { startsWith: "propose_" } }],
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, content: true, toolName: true },
  });
  return toTranscript(rows);
}
