"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Phone setup moved into the Phone system area. */
export default function PhonesRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace(`/phone-system/phones${window.location.search}`); }, [router]);
  return null;
}
