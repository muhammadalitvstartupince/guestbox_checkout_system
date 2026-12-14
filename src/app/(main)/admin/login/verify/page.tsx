import { redirect } from "next/navigation";
import { hasPending2FA } from "@/lib/auth/two-factor";
import { VerifyCodeForm } from "./VerifyCodeForm";

export default async function VerifyCodePage() {
  const hasPending = await hasPending2FA();
  if (!hasPending) redirect("/admin/login");

  return <VerifyCodeForm />;
}
