import { NextRequest, NextResponse } from "next/server";
import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";

export async function GET(req: NextRequest) {
  await verifyAdminSession();

  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (!q || q.length < 2) return NextResponse.json([]);

  const orders = await prisma.order.findMany({
    where: {
      OR: [
        { firstName: { contains: q, mode: "insensitive" } },
        { lastName: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { phone: { contains: q } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      status: true,
      amountCents: true,
      createdAt: true,
      quantity: true,
    },
  });

  return NextResponse.json(orders);
}
