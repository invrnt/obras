"use client";

import { useEffect } from "react";

import { initExclusiveMedia } from "@/lib/client/exclusive-media";
import { initInstall } from "@/lib/client/install";

/** Registers the service worker, captures the install prompt early and keeps a single audio playing at a time. */
export function AppBoot() {
  useEffect(() => initInstall(), []);
  useEffect(() => initExclusiveMedia(), []);
  return null;
}
