"use server";

import { verifyAdminSession } from "@/lib/auth/dal";

export interface ActionState {
  status: "idle" | "success" | "error";
  message?: string;
}

export async function sendTestZohoErrorNotification(_prev: ActionState): Promise<ActionState> {
  await verifyAdminSession();

  const webhookUrl = process.env.SLACK_ERROR_NOTIFICATION_WEBHOOK_URL;
  if (!webhookUrl) {
    return { status: "error", message: "SLACK_ERROR_NOTIFICATION_WEBHOOK_URL is not configured in environment." };
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `<!channel> *Zoho Invoice Sync Failed (Test)*\nOrder: ORD-0000-TEST\nCustomer: Jane Doe (jane@example.com)\nError: This is a test notification from GuestBox admin`,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) return { status: "error", message: `Slack returned ${res.status}. Check your webhook URL.` };
    return { status: "success", message: "Test error notification sent to Slack." };
  } catch {
    return { status: "error", message: "Failed to reach Slack. Check your webhook URL." };
  }
}
