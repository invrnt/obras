"use client";

import { useEffect } from "react";

import { initInstall } from "@/lib/client/install";

/** Registers the service worker and captures the install prompt as early as possible. */
export function AppBoot() {
  useEffect(() => initInstall(), []);
  return null;
}
