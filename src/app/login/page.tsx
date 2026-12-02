import { Suspense } from "react";
import AuthScreen from "@/components/AuthScreen";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#0d0d0d]" />}>
      <AuthScreen />
    </Suspense>
  );
}
