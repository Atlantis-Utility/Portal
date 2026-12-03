"use client";

import PhonesManager from "@/components/pbx/PhonesManager";
import { usePbx } from "@/components/pbx/PbxProvider";

export default function PbxPhonesPage() {
  const { accountId } = usePbx();
  return <PhonesManager accountId={accountId} embedded />;
}
