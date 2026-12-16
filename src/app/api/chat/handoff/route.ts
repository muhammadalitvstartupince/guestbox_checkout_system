import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { fireHandoffWebhook } from "@/lib/chatbot/webhooks";

export async function POST(req: NextRequest) {
  try {
    const { conversationId, name, phone, reason } = (await req.json()) as {
      conversationId: string;
      name: string;
      phone: string;
      reason?: string;
    };

    if (!conversationId || !name?.trim() || !phone?.trim()) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const safeName = name.trim().slice(0, 100);
    const safePhone = phone.trim().slice(0, 30);
    const safeReason = reason?.trim().slice(0, 500) || "";

    const conversation = await prisma.chatConversation.findUnique({
      where: { id: conversationId },
      include: { checkoutPage: { select: { title: true, slug: true } } },
    });

    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    // Update conversation status
    await prisma.chatConversation.update({
      where: { id: conversationId },
      data: { status: "waiting_for_agent", handoffRequestedAt: new Date(), lastMessageAt: new Date() },
    });

    // Log system message
    await prisma.chatMessage.create({
      data: {
        conversationId,
        role: "system",
        content: `Customer requested human agent. Name: ${safeName}, Phone: ${safePhone}${safeReason ? `, Reason: ${safeReason}` : ""}`,
      },
    });

    // Use form name (splits "John Doe" into first/last), fallback to DB
    const nameParts = safeName.split(/\s+/);
    const firstName = nameParts[0] || conversation.firstName;
    const lastName = nameParts.slice(1).join(" ") || conversation.lastName;

    // Fire Slack webhook (non-blocking)
    fireHandoffWebhook({
      id: conversationId,
      firstName,
      lastName,
      email: conversation.email,
      phone: safePhone,
      reason: safeReason || undefined,
      checkoutPage: conversation.checkoutPage,
    }).catch(() => {});

    return NextResponse.json({
      reply: `Thanks ${safeName}! Our team has been notified and will reach out to you at **${safePhone}** shortly. You can also reach us directly:\n- **Email**: sales@guestbox.tv\n- **Schedule a call**: [Book here](https://guestbox.tv/schedule-one-on-one-demo/)`,
    });
  } catch (err) {
    console.error("Handoff API error:", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
