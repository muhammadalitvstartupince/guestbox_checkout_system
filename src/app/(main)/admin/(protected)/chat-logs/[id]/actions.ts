"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/client";
import { verifySession } from "@/lib/auth/dal";

export async function markChatContacted(conversationId: string) {
  await verifySession();

  await prisma.chatConversation.update({
    where: { id: conversationId },
    data: { status: "contacted", contactedAt: new Date() },
  });

  revalidatePath(`/admin/chat-logs/${conversationId}`);
  revalidatePath("/admin/chat-logs");
}

export async function saveChatNote(conversationId: string, notes: string) {
  await verifySession();

  await prisma.chatConversation.update({
    where: { id: conversationId },
    data: { adminNotes: notes.trim() || null },
  });

  revalidatePath(`/admin/chat-logs/${conversationId}`);
}
