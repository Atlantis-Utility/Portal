"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Schedules are called timeframes now (RingLogix's own word). */
export default function SchedulesRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace(`/phone-system/timeframes${window.location.search}`); }, [router]);
  return null;
}
